//
//  speech_transcribe.m
//  泡泡聊天 App —— macOS 原生离线语音转写 CLI（Speech framework / SFSpeechRecognizer）
//
//  构建：node scripts/build-asr-native.mjs（等价命令见下）
//    /usr/bin/clang -fobjc-arc -O2 -framework Foundation -framework Speech \
//        -o build/asr/speech-transcribe server/asr/macos/speech_transcribe.m
//
//  用法：
//    build/asr/speech-transcribe <audio-file> [locale]
//      audio-file : wav / m4a / aiff / caf 等 AVFoundation 可解码的音频文件
//      locale     : BCP-47 语言标识，默认 zh-CN
//
//  环境变量：
//    ASR_TIMEOUT_MS    识别超时毫秒数，默认 30000，下限 100，上限 600000
//    ASR_ALLOW_NETWORK 设为 1/true/yes/on 时允许联网识别（优先尝试离线，失败后回退联网）
//    ASR_PUNCTUATION   设为 1/true/yes/on 时给识别请求打开自动标点（addsPunctuation，需 macOS 13+；
//                      低版本或运行时无该属性时自动跳过），实际生效值在 JSON 的 punctuation 字段返回
//    ASR_FORCE_AUTH_REQUEST 设为 1 时强制调用 requestAuthorization
//                      （仅用于本进程已具备 bundle 身份 + NSSpeechRecognitionUsageDescription 的场景；
//                       裸 CLI 下该调用会被 TCC 直接 SIGABRT，故默认跳过）
//
//  输出（stdout 有且仅有一行 JSON，所有诊断信息一律走 stderr）：
//    成功：{"ok":true,"text":"识别文本","locale":"zh-CN","onDevice":true,"elapsedMs":1234,
//           "confidence":0.987,"punctuation":false}
//    失败：{"ok":false,"code":"authorization|unavailable|decode|timeout|unsupported-locale|other","error":"人类可读原因"}
//          并以退出码 1 结束。
//    - 成功但识别结果为空（音频无人声 / 没听清）：{"ok":true,"text":"","confidence":0}，仍属成功。
//    - elapsedMs 为进程内从 main() 入口到拿到最终结果的实际耗时（不含进程启动开销）。
//    - confidence 为 bestTranscription.segments 按 duration 加权的平均置信度（0–1，保留 3 位小数）；
//      segments 为空或总时长为 0、文本为空时给 0。
//    - punctuation 为 addsPunctuation 的实际生效值（请求开启且运行时支持才为 true）。
//
//  实现要点：
//    1. stdout 隔离：启动即 dup2(stderr, stdout)，框架/NSLog 的任何噪声都进 stderr，
//       只有最终 JSON 通过预先 dup 的原始 stdout fd 写出，保证 stdout 单行纯 JSON。
//    2. 授权：先读 authorizationStatus；denied/restricted 直接报 authorization 错误。
//       notDetermined 时只有当进程具备 bundle 身份且 Info.plist 含
//       NSSpeechRecognitionUsageDescription（或显式 ASR_FORCE_AUTH_REQUEST=1）才调用
//       requestAuthorization 并最多等 5 秒；否则跳过——裸 CLI 无 TCC 身份，调用会 SIGABRT。
//       跳过后按需求“notDetermined 但 on-device 可用则继续”继续尝试。
//    3. 超时：ASR_TIMEOUT_MS 由 runloop 轮询里的 deadline 强制生效，超时 cancel 任务并报 timeout。
//
#import <Foundation/Foundation.h>
#import <Speech/Speech.h>

#include <errno.h>
#include <math.h>
#include <stdlib.h>
#include <unistd.h>

#pragma mark - stdout 隔离与 JSON 输出

static int gRealStdoutFD = -1;

// 把 stdout 重定向到 stderr，保留一份原始 stdout 供最终 JSON 使用。
static void ASRBeginStdoutIsolation(void) {
    gRealStdoutFD = dup(STDOUT_FILENO);
    if (gRealStdoutFD < 0) {
        // dup 失败时保持原 stdout 不动，仅在最后写 JSON。
        return;
    }
    dup2(STDERR_FILENO, STDOUT_FILENO);
}

static void ASRWriteAll(int fd, NSData *data) {
    if (fd < 0 || data.length == 0) {
        return;
    }
    const uint8_t *cursor = (const uint8_t *)data.bytes;
    size_t remaining = data.length;
    while (remaining > 0) {
        ssize_t written = write(fd, cursor, remaining);
        if (written < 0) {
            if (errno == EINTR) {
                continue;
            }
            return;
        }
        if (written == 0) {
            return;
        }
        cursor += (size_t)written;
        remaining -= (size_t)written;
    }
}

// 用 NSJSONSerialization 生成带引号的转义字符串（含引号），避免手写转义出错。
static NSString *ASRJSONQuote(NSString *value) {
    if (value == nil) {
        return @"\"\"";
    }
    NSError *error = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:@[ value ] options:0 error:&error];
    if (data == nil) {
        return @"\"\"";
    }
    NSString *wrapped = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    if (wrapped.length < 2) {
        return @"\"\"";
    }
    return [wrapped substringWithRange:NSMakeRange(1, wrapped.length - 2)];
}

static void ASREmitJSONLine(NSString *json) {
    NSString *line = [json stringByAppendingString:@"\n"];
    NSData *data = [line dataUsingEncoding:NSUTF8StringEncoding];
    if (data == nil) {
        return;
    }
    int fd = (gRealStdoutFD >= 0) ? gRealStdoutFD : STDOUT_FILENO;
    ASRWriteAll(fd, data);
}

static void ASREmitError(NSString *code, NSString *message) {
    fprintf(stderr, "[asr] error code=%s message=%s\n",
            [(code ?: @"other") UTF8String], [(message ?: @"") UTF8String]);
    NSString *json = [NSString stringWithFormat:@"{\"ok\":false,\"code\":%@,\"error\":%@}",
                                                ASRJSONQuote(code ?: @"other"),
                                                ASRJSONQuote(message ?: @"")];
    ASREmitJSONLine(json);
    exit(1);
}

// 置信度按 3 位小数输出；用手写千分位拼接，避免 %f 受进程 locale 影响产生逗号小数点。
static NSString *ASRFormatConfidence(double value) {
    if (!isfinite(value)) {
        return @"0.000";
    }
    double clamped = value < 0.0 ? 0.0 : (value > 1.0 ? 1.0 : value);
    long long milli = (long long)llround(clamped * 1000.0);
    if (milli < 0) {
        milli = 0;
    }
    if (milli > 1000) {
        milli = 1000;
    }
    return [NSString stringWithFormat:@"%lld.%03lld", milli / 1000, milli % 1000];
}

// 按 segment 时长加权平均置信度；没有 segment 或总权重为 0 时返回 0。
static double ASRWeightedConfidence(SFTranscription *transcription) {
    if (transcription == nil) {
        return 0.0;
    }
    NSArray<SFTranscriptionSegment *> *segments = transcription.segments;
    if (segments.count == 0) {
        return 0.0;
    }
    double weightedSum = 0.0;
    double totalDuration = 0.0;
    for (SFTranscriptionSegment *segment in segments) {
        if (![segment isKindOfClass:[SFTranscriptionSegment class]]) {
            continue;
        }
        double duration = segment.duration;
        if (duration <= 0.0) {
            continue;
        }
        weightedSum += (double)segment.confidence * duration;
        totalDuration += duration;
    }
    if (totalDuration <= 0.0) {
        return 0.0;
    }
    return weightedSum / totalDuration;
}

static void ASREmitSuccess(NSString *text, NSString *localeId, BOOL onDevice, long long elapsedMs,
                           double confidence, BOOL punctuation) {
    NSString *json = [NSString stringWithFormat:
        @"{\"ok\":true,\"text\":%@,\"locale\":%@,\"onDevice\":%@,\"elapsedMs\":%lld,"
         "\"confidence\":%@,\"punctuation\":%@}",
        ASRJSONQuote(text ?: @""), ASRJSONQuote(localeId ?: @""),
        onDevice ? @"true" : @"false", elapsedMs,
        ASRFormatConfidence(confidence), punctuation ? @"true" : @"false"];
    ASREmitJSONLine(json);
}

#pragma mark - 诊断日志（只写 stderr）

static void ASRLog(NSString *format, ...) NS_FORMAT_FUNCTION(1, 2);

static void ASRLog(NSString *format, ...) {
    va_list args;
    va_start(args, format);
    NSString *message = [[NSString alloc] initWithFormat:format arguments:args];
    va_end(args);
    fprintf(stderr, "[asr] %s\n", [message UTF8String]);
}

#pragma mark - 环境变量

static BOOL ASRBoolEnv(const char *name) {
    const char *raw = getenv(name);
    if (raw == NULL) {
        return NO;
    }
    NSString *value = [[[NSString stringWithUTF8String:raw] ?: @"" lowercaseString]
        stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    return [value isEqualToString:@"1"] || [value isEqualToString:@"true"] ||
           [value isEqualToString:@"yes"] || [value isEqualToString:@"on"];
}

static NSInteger ASRIntEnv(const char *name, NSInteger fallback) {
    const char *raw = getenv(name);
    if (raw == NULL) {
        return fallback;
    }
    NSString *value = [NSString stringWithUTF8String:raw] ?: @"";
    NSScanner *scanner = [NSScanner scannerWithString:value];
    NSInteger parsed = 0;
    if ([scanner scanInteger:&parsed] && scanner.isAtEnd) {
        return parsed;
    }
    return fallback;
}

#pragma mark - 授权

// 裸 CLI 没有 bundle 身份：TCC 会以 SIGABRT 终止任何 requestAuthorization 调用
// （crash log: Termination Reason namespace "TCC" ...）。
// 只有当进程确实处于 bundle 中、且 Info.plist 提供了语音识别用途说明时，弹窗授权才有意义。
static BOOL ASRHasBundleSpeechUsageDescription(void) {
    NSBundle *bundle = [NSBundle mainBundle];
    if (bundle == nil || bundle.bundleIdentifier.length == 0) {
        return NO;
    }
    id value = bundle.infoDictionary[@"NSSpeechRecognitionUsageDescription"];
    return [value isKindOfClass:[NSString class]] && [(NSString *)value length] > 0;
}

// 返回最终授权状态；调用方据此决定是否报 authorization 错误。
static SFSpeechRecognizerAuthorizationStatus ASREnsureAuthorization(void) {
    SFSpeechRecognizerAuthorizationStatus status = [SFSpeechRecognizer authorizationStatus];
    if (status == SFSpeechRecognizerAuthorizationStatusAuthorized) {
        ASRLog(@"authorization: authorized");
        return status;
    }
    if (status == SFSpeechRecognizerAuthorizationStatusDenied ||
        status == SFSpeechRecognizerAuthorizationStatusRestricted) {
        ASRLog(@"authorization: denied/restricted（status=%ld）", (long)status);
        return status;
    }

    // status == notDetermined
    BOOL forceRequest = ASRBoolEnv("ASR_FORCE_AUTH_REQUEST");
    if (!ASRHasBundleSpeechUsageDescription() && !forceRequest) {
        ASRLog(@"authorization: notDetermined；裸 CLI 无 bundle 身份，跳过 requestAuthorization"
                "（该调用会被 TCC SIGABRT），若 on-device 可用则继续识别");
        return status;
    }

    ASRLog(@"authorization: 发起 requestAuthorization（最多等待 5s）");
    __block SFSpeechRecognizerAuthorizationStatus callbackStatus = status;
    dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus newStatus) {
        callbackStatus = newStatus;
        dispatch_semaphore_signal(semaphore);
    }];
    long waitResult = dispatch_semaphore_wait(
        semaphore, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(5 * NSEC_PER_SEC)));
    status = [SFSpeechRecognizer authorizationStatus];
    if (waitResult != 0) {
        ASRLog(@"authorization: 5s 内未收到授权回调，当前状态=%ld", (long)status);
    }
    if (status == SFSpeechRecognizerAuthorizationStatusDenied ||
        status == SFSpeechRecognizerAuthorizationStatusRestricted) {
        ASRLog(@"authorization: denied/restricted（status=%ld）", (long)status);
    } else if (callbackStatus == SFSpeechRecognizerAuthorizationStatusDenied ||
               callbackStatus == SFSpeechRecognizerAuthorizationStatusRestricted) {
        ASRLog(@"authorization: 回调返回 denied/restricted（status=%ld）", (long)callbackStatus);
        return callbackStatus;
    } else if (status == SFSpeechRecognizerAuthorizationStatusNotDetermined) {
        ASRLog(@"authorization: 仍为 notDetermined，按 on-device 能力继续尝试");
    } else {
        ASRLog(@"authorization: 已授权");
    }
    return status;
}

#pragma mark - 错误分类

static BOOL ASRErrorMeansNoSpeech(NSError *error) {
    if (error == nil) {
        return NO;
    }
    NSString *description = error.localizedDescription ?: @"";
    NSString *lower = [description lowercaseString];
    // 系统在“音频中检测不到语音”时会以 kAFAssistantErrorDomain 1110 或
    // “No speech detected” 之类的错误回调，而非返回空结果；按需求视为成功（text 为空）。
    if ([lower containsString:@"no speech"] || [lower containsString:@"no speech detected"] ||
        [lower containsString:@"未检测到语音"] || [lower containsString:@"没有检测到语音"]) {
        return YES;
    }
    return NO;
}

static NSString *ASRErrorCodeForError(NSError *error) {
    if (error == nil) {
        return @"other";
    }
    NSString *domain = error.domain ?: @"";
    NSString *description = error.localizedDescription ?: @"";
    NSString *lower = [description lowercaseString];

    if ([domain isEqualToString:@"AVFoundationErrorDomain"] ||
        [domain isEqualToString:@"CoreMediaErrorDomain"] ||
        [domain isEqualToString:@"NSOSStatusErrorDomain"]) {
        return @"decode";
    }
    if ([lower containsString:@"network"] || [lower containsString:@"internet"] ||
        [lower containsString:@"not available"] || [lower containsString:@"unavailable"] ||
        [lower containsString:@"offline"] || [lower containsString:@"服务不可用"] ||
        [lower containsString:@"网络"]) {
        return @"unavailable";
    }
    if ([lower containsString:@"audio"] || [lower containsString:@"decode"] ||
        [lower containsString:@"format"] || [lower containsString:@"文件"] ||
        [lower containsString:@"媒体"]) {
        return @"decode";
    }
    if ([lower containsString:@"locale"] || [lower containsString:@"language"] ||
        [lower containsString:@"not supported"] || [lower containsString:@"不支持"]) {
        return @"unsupported-locale";
    }
    if ([lower containsString:@"unauthorized"] || [lower containsString:@"authorization"] ||
        [lower containsString:@"permission"] || [lower containsString:@"授权"]) {
        return @"authorization";
    }
    return @"other";
}

#pragma mark - 识别

// 单次识别；返回 YES 表示拿到最终结果（可能为空文本），NO 表示出错或超时。
static BOOL ASRRecognizeFile(SFSpeechRecognizer *recognizer,
                             NSString *path,
                             BOOL requireOnDevice,
                             NSDate *deadline,
                             BOOL requirePunctuation,
                             NSString *__autoreleasing *outText,
                             double *outConfidence,
                             NSError *__autoreleasing *outError,
                             BOOL *outTimedOut,
                             BOOL *outPunctuationApplied) {
    SFSpeechURLRecognitionRequest *request =
        [[SFSpeechURLRecognitionRequest alloc] initWithURL:[NSURL fileURLWithPath:path]];
    if (request == nil) {
        if (outError) {
            *outError = [NSError errorWithDomain:@"paopao.asr"
                                            code:-1
                                        userInfo:@{NSLocalizedDescriptionKey: @"无法创建 SFSpeechURLRecognitionRequest"}];
        }
        return NO;
    }
    request.requiresOnDeviceRecognition = requireOnDevice;
    request.shouldReportPartialResults = NO;
    if (@available(macOS 10.15, *)) {
        request.taskHint = SFSpeechRecognitionTaskHintDictation;
    }

    // 自动标点：addsPunctuation 从 macOS 13 才有，低版本 / 运行时缺失时安全跳过。
    BOOL punctuationApplied = NO;
    if (requirePunctuation) {
        if (@available(macOS 13.0, *)) {
            if ([request respondsToSelector:@selector(setAddsPunctuation:)]) {
                request.addsPunctuation = YES;
                punctuationApplied = YES;
            } else {
                ASRLog(@"ASR_PUNCTUATION=1 但当前运行时没有 addsPunctuation，已跳过标点");
            }
        } else {
            ASRLog(@"ASR_PUNCTUATION=1 但系统低于 macOS 13（addsPunctuation 不可用），已跳过标点");
        }
    }
    if (outPunctuationApplied) {
        *outPunctuationApplied = punctuationApplied;
    }

    id stateToken = [[NSObject alloc] init];
    __block BOOL finished = NO;
    __block NSString *finalText = nil;
    __block double finalConfidence = 0.0;
    __block NSError *finalError = nil;

    __block SFSpeechRecognitionTask *task = nil;
    task = [recognizer recognitionTaskWithRequest:request
                                    resultHandler:^(SFSpeechRecognitionResult *result, NSError *error) {
        if (error != nil) {
            @synchronized (stateToken) {
                if (finished) {
                    return;
                }
                finalError = error;
                finished = YES;
            }
            CFRunLoopStop(CFRunLoopGetMain());
            return;
        }
        if (result.isFinal) {
            @synchronized (stateToken) {
                if (finished) {
                    return;
                }
                finalText = result.bestTranscription.formattedString ?: @"";
                finalConfidence = ASRWeightedConfidence(result.bestTranscription);
                finished = YES;
            }
            CFRunLoopStop(CFRunLoopGetMain());
        }
        // shouldReportPartialResults = NO，正常不会走到非 final 分支。
    }];

    if (task == nil) {
        if (outError) {
            *outError = [NSError errorWithDomain:@"paopao.asr"
                                            code:-2
                                        userInfo:@{NSLocalizedDescriptionKey: @"无法创建识别任务（SFSpeechRecognitionTask 为 nil）"}];
        }
        return NO;
    }

    // 给主 runloop 加一个空 port，避免 runMode 在没有输入源时立刻返回导致忙等。
    NSPort *keepAlivePort = [NSPort port];
    [[NSRunLoop currentRunLoop] addPort:keepAlivePort forMode:NSDefaultRunLoopMode];

    BOOL timedOut = NO;
    while (YES) {
        BOOL done = NO;
        {
            @synchronized (stateToken) {
                done = finished;
            }
        }
        if (done) {
            break;
        }
        NSTimeInterval remaining = [deadline timeIntervalSinceNow];
        if (remaining <= 0) {
            timedOut = YES;
            break;
        }
        NSTimeInterval slice = remaining < 0.05 ? remaining : 0.05;
        [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode
                                 beforeDate:[NSDate dateWithTimeIntervalSinceNow:slice]];
    }

    [[NSRunLoop currentRunLoop] removePort:keepAlivePort forMode:NSDefaultRunLoopMode];

    if (timedOut) {
        [task cancel];
        if (outTimedOut) {
            *outTimedOut = YES;
        }
        return NO;
    }

    NSString *text = nil;
    NSError *error = nil;
    double confidence = 0.0;
    @synchronized (stateToken) {
        text = finalText;
        error = finalError;
        confidence = finalConfidence;
    }
    if (error != nil) {
        if (outError) {
            *outError = error;
        }
        return NO;
    }
    if (outText) {
        *outText = text ?: @"";
    }
    if (outConfidence) {
        *outConfidence = confidence;
    }
    return YES;
}

#pragma mark - main

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        ASRBeginStdoutIsolation();
        NSDate *startedAt = [NSDate date];

        if (argc < 2) {
            ASREmitError(@"other", @"用法: speech-transcribe <audio-file> [locale]");
        }

        NSString *audioPath = [NSString stringWithUTF8String:argv[1]] ?: @"";
        NSString *localeId = (argc > 2) ? ([NSString stringWithUTF8String:argv[2]] ?: @"zh-CN") : @"zh-CN";
        localeId = [localeId stringByReplacingOccurrencesOfString:@"_" withString:@"-"];
        localeId = [localeId stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (localeId.length == 0) {
            localeId = @"zh-CN";
        }

        BOOL allowNetwork = ASRBoolEnv("ASR_ALLOW_NETWORK");
        BOOL requireOnDevice = !allowNetwork;
        BOOL requirePunctuation = ASRBoolEnv("ASR_PUNCTUATION");
        NSInteger timeoutMs = ASRIntEnv("ASR_TIMEOUT_MS", 30000);
        if (timeoutMs < 100) {
            timeoutMs = 100;
        }
        if (timeoutMs > 600000) {
            timeoutMs = 600000;
        }
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:(NSTimeInterval)timeoutMs / 1000.0];

        ASRLog(@"input=%@ locale=%@ allowNetwork=%@ punctuation=%@ timeoutMs=%ld",
               audioPath, localeId, allowNetwork ? @"YES" : @"NO",
               requirePunctuation ? @"YES" : @"NO", (long)timeoutMs);

        // 1. 输入文件校验（清晰的错误，避免把无意义的路径交给 Speech 框架）。
        NSFileManager *fileManager = [NSFileManager defaultManager];
        BOOL isDirectory = NO;
        if (![fileManager fileExistsAtPath:audioPath isDirectory:&isDirectory]) {
            ASREmitError(@"decode", [NSString stringWithFormat:@"音频文件不存在: %@", audioPath]);
        }
        if (isDirectory) {
            ASREmitError(@"decode", [NSString stringWithFormat:@"目标路径是目录，不是音频文件: %@", audioPath]);
        }
        NSError *attributesError = nil;
        NSDictionary *attributes = [fileManager attributesOfItemAtPath:audioPath error:&attributesError];
        if (attributes == nil) {
            ASREmitError(@"decode", [NSString stringWithFormat:@"无法读取音频文件属性: %@",
                                                               attributesError.localizedDescription ?: @""]);
        }
        if ([[attributes objectForKey:NSFileSize] unsignedLongLongValue] == 0) {
            ASREmitError(@"decode", [NSString stringWithFormat:@"音频文件为空（0 字节）: %@", audioPath]);
        }

        // 2. 语言/识别器。
        NSLocale *locale = [NSLocale localeWithLocaleIdentifier:localeId];
        SFSpeechRecognizer *recognizer = [[SFSpeechRecognizer alloc] initWithLocale:locale];
        if (recognizer == nil) {
            ASREmitError(@"unsupported-locale", [NSString stringWithFormat:
                @"当前系统 Speech framework 不支持 locale: %@", localeId]);
        }
        BOOL supportsOnDevice = recognizer.supportsOnDeviceRecognition;
        ASRLog(@"recognizer: available=%@ supportsOnDevice=%@",
               recognizer.isAvailable ? @"YES" : @"NO", supportsOnDevice ? @"YES" : @"NO");

        if (requireOnDevice && !supportsOnDevice) {
            ASREmitError(@"unavailable", [NSString stringWithFormat:
                @"locale %@ 在本机不支持离线识别（requiresOnDeviceRecognition），"
                 "可设置 ASR_ALLOW_NETWORK=1 允许联网识别", localeId]);
        }

        // 3. 授权。
        SFSpeechRecognizerAuthorizationStatus authStatus = ASREnsureAuthorization();
        if (authStatus == SFSpeechRecognizerAuthorizationStatusDenied ||
            authStatus == SFSpeechRecognizerAuthorizationStatusRestricted) {
            ASREmitError(@"authorization",
                         @"语音识别权限未授予（系统设置 → 隐私与安全性 → 语音识别）。");
        }

        // 4. 识别：默认强制离线；允许联网时先尽量离线，失败后回退联网一次。
        BOOL timedOut = NO;
        BOOL usedOnDevice = requireOnDevice;
        BOOL punctuationApplied = NO;
        NSError *recognitionError = nil;
        NSString *text = nil;
        double confidence = 0.0;

        BOOL ok = ASRRecognizeFile(recognizer, audioPath, requireOnDevice, deadline,
                                   requirePunctuation, &text, &confidence,
                                   &recognitionError, &timedOut, &punctuationApplied);

        BOOL canFallback = (!ok && !timedOut && allowNetwork && supportsOnDevice &&
                            !ASRErrorMeansNoSpeech(recognitionError) &&
                            [deadline timeIntervalSinceNow] > 0.5);
        if (canFallback) {
            ASRLog(@"离线识别失败（%@），按 ASR_ALLOW_NETWORK 回退联网识别",
                   recognitionError.localizedDescription ?: @"unknown");
            usedOnDevice = NO;
            recognitionError = nil;
            confidence = 0.0;
            ok = ASRRecognizeFile(recognizer, audioPath, NO, deadline,
                                  requirePunctuation, &text, &confidence,
                                  &recognitionError, &timedOut, &punctuationApplied);
        }

        long long elapsedMs = (long long)(-[startedAt timeIntervalSinceNow] * 1000.0 + 0.5);

        // 5. 输出。
        if (timedOut) {
            ASREmitError(@"timeout", [NSString stringWithFormat:
                @"识别超时（ASR_TIMEOUT_MS=%ld ms）", (long)timeoutMs]);
        }

        if (!ok) {
            if (ASRErrorMeansNoSpeech(recognitionError)) {
                ASRLog(@"识别结果为空（未检测到语音），按成功返回空文本");
                ASREmitSuccess(@"", localeId, usedOnDevice, elapsedMs, 0.0, punctuationApplied);
                return 0;
            }
            NSString *code = ASRErrorCodeForError(recognitionError);
            NSString *detail = [NSString stringWithFormat:@"%@（domain=%@ code=%ld）",
                                                       recognitionError.localizedDescription ?: @"未知错误",
                                                       recognitionError.domain ?: @"",
                                                       (long)recognitionError.code];
            ASREmitError(code, detail);
        }

        // 空文本（含纯空白）confidence 一律归 0，符合服务端“没听清”的判定。
        NSString *trimmedText = [text stringByTrimmingCharactersInSet:
            [NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (trimmedText.length == 0) {
            confidence = 0.0;
        }
        ASRLog(@"识别完成: chars=%lu elapsedMs=%lld confidence=%@ punctuation=%@",
               (unsigned long)text.length, elapsedMs,
               ASRFormatConfidence(confidence), punctuationApplied ? @"YES" : @"NO");
        ASREmitSuccess(text, localeId, usedOnDevice, elapsedMs, confidence, punctuationApplied);
        return 0;
    }
}
