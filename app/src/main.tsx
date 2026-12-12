import { createRoot } from "react-dom/client";
import { applyStoredAppearance } from "./appearance";
import { applyStoredFamiliarScale } from "./familiarScale.ts";
import { applyStoredTheme } from "./theme";
import { applyStoredBubbleStyle } from "./bubbleStyle";
import { applyStoredChatBackground } from "./chatBackground";
import { initDevice } from "./device.ts";
import { Root } from "./Root";
import { trackMorphOrigin } from "./motion.ts";
import "./styles.css";
import "./fireworks.css";
// 隐藏互动特效（彩蛋）：▸ 炸弹 / 屎 / 炸屎 / 彩纸 / 爱心
import "./comicEffect.css";
// 聊天框「小氧惢生日快乐」生日特效（蛋糕 + 环绕烟花）：跟在烟花之后，
// 只新增 .birthday-fx / .bd-* 类，颜色不跟主题走（演出本身是影院感）。
import "./birthdayCake.css";
import "./moments.css";
import "./nearby.css";
// 匿名留言墙：飘屏动画 + 留言卡片，只新增 .anon-* 类，配色走主题 token。
import "./anonymousWall.css";
import "./miniapps.css";
import "./reminders.css";
import "./theme.css";
import "./apple.css";
import "./onboarding.css";
import "./inviteCard.css";
import "./motion.css";
import "./polish.css";
import "./motion-final.css";
// 主题皮肤层：毛玻璃（glass.css）→ 其余主题（themes.css）→ 二级页面玻璃覆盖。
import "./glass.css";
import "./themes.css";
import "./glass-pages.css";
// 设备自适应层必须最后加载，才能覆盖前面各页面的通用样式。
import "./device.css";
// 视觉改版层：头像 monogram + 文件传输助手说明卡，必须排在所有主题皮肤之后。
import "./avatar.css";
import "./assistant.css";
// 气泡材质层：只改自己发出的气泡，必须排在主题 / 玻璃 / 设备层之后。
import "./bubble.css";
// 聊天样式设置面板（xl 弹窗 + 预览），只服务 ChatStyleModal。
import "./chatStyle.css";
// 关系模式（情侣 / 兄弟 / 闺蜜 / 家人）：右栏模式色 + 聊天区 12 套配色，
// 必须排在所有主题皮肤 / 设备层 / 视觉改版层之后，才能覆盖 apple.css 的 `.chat.is-couple`。
import "./relationship.css";
// 自建关系弹窗（名字 + 图标 + 颜色）：只服务 CustomRelationshipModal，
// 排在 relationship.css 之后，颜色走语义 token，深浅 / 毛玻璃自动适配。
import "./customRelationship.css";
import "./relationshipHandover.css";
// 邀请码输入框（手机优先）：说明行 + 右上角「粘贴」按钮 + 识别提示。
// 只新增 .invite-code-* 类，输入框本体仍沿用各页面原有的样式。
import "./inviteCode.css";
// 恋爱空间（情侣专属二级页）：四功能 tab、纪念日海报 canvas、打卡日历。
// 只新增 .love-* 页面级样式 + 侧栏入口小修饰，颜色全走语义 token，
// 深浅色 / 毛玻璃 / 减少动效自动生效。
import "./love.css";
// 金币机制（金币中心 / 侧栏胶囊 / 游戏商店 / 宠物余额）：排在功能层之后、
// 键盘 / 设备层之前；颜色走语义 token，深浅色 / 毛玻璃 / 8 套主题一起生效。
import "./coin.css";
// 好友礼物与亲密度（送礼物弹窗 / 聊天头部徽章 / 礼物消息卡片）：跟在金币之后、
// 键盘层之前；颜色走语义 token，深浅色 / 毛玻璃 / 8 套主题自动适配。
import "./gift.css";
// 管理员主页面「审核工作台」：整页布局 / 左侧功能导航 / 手机单栏。
import "./admin.css";
// 送礼特效（送礼物时全屏播放的专属动画）：每件礼物一套舞台，跟在 gift.css 之后，
// 它要复用 / 覆盖礼物卡片的 accent / tint 变量，也必须排在主题层之后。
import "./giftEffect.css";
// 键盘交互层：搜索面板（⌘K）、快捷键帮助面板、键盘焦点环。
// 必须排在主题皮肤与设备层之后，颜色走语义 token 才能跟主题 / 深色 / 毛玻璃一起变。
import "./shortcuts.css";
// PWA 安装入口：登录页「安装到桌面 / 主屏幕」与设置页入口。
import "./install.css";
// 左右两栏宽度调节（拖拽手柄）：排在所有皮肤 / 设备层之后，手柄颜色和命中区域才不会被覆盖。
import "./resize.css";
// 深色层次层：只作用于默认主题 + 深色，把纯黑平面拆成有层次的深色表面。
import "./dark.css";
// Apple 原生收口层：桌面铺满窗口、快捷栏单色图标、登录页表单化；必须最后加载。
import "./native.css";
// 多账号切换弹窗（设置 → 切换账号）：只新增账号行样式，颜色走语义 token。
import "./accountSwitch.css";
// AI 层：输入条 AI 帮写面板、AI 自动回复状态条与设置弹窗；排在收口层之后。
import "./ai.css";
// AI 助手（AI 作为用户）：侧栏特殊行、聊天页 AI 模式、✦ 头像与命令 chip；排在 ai.css 之后。
import "./aiUser.css";
import "./brandLogo.css";
// AI 助手 3D 角色面板（接入手交包 paopao-avatar/）
import "./aiAvatar3d.css";
// 微信式单向拉黑：聊天页横幅 + 被拉黑方「发送尝试→本地失败气泡（红叉+文案）」；
// 排在 aiUser.css 之后，颜色走语义 token，深浅模式 / 毛玻璃皮肤自动适配。
import "./block.css";
// AI 实体宠物「小泡泡」：角色层（PetMascot）+ 交互层（AiPet）。
// 固定悬浮层 z-index 50，在内容之上、弹窗遮罩之下，不参与主题覆盖；两份都排在 aiUser.css 之后。
import "./petMascot.css";
// 男版（助手性别可切换）的几何与配色；复用 petMascot.css 的表情/动画/降级规则。
import "./petMascotMale.css";
// 泡泡衣橱：装扮/特效浮层（PetCosmetics）与衣橱面板样式。
import "./petCosmetics.css";
import "./aiPet.css";
import "./petWardrobe.css";
// 小泡泡语音面板（说话 / 听你说话 / 自定义音色）：只服务 PetVoicePanel。
import "./petVoice.css";
// 情侣证书 / 恋爱天数卡：绑定成功页入口、关系面板入口、证书弹层与 Canvas 预览。
// 只服务 CoupleCertificateModal 与两处入口卡，颜色走语义 token，深浅 / 毛玻璃自动适配。
import "./coupleCertificate.css";
// 情侣新手 3 步任务（改情侣昵称 → 设纪念日 → 发第一条消息）：聊天页顶部任务卡 + 两个弹窗。
// 只服务 CoupleNewbieTasks，颜色走语义 token，深浅 / 毛玻璃 / 8 套主题自动适配。
import "./coupleTasks.css";
// 聊天消息多选（批量转发 / 收藏 / 复制 / 删除）与转发目标选择器。
import "./multiSelect.css";
// 转聊天记录（合并转发）：消息里的「聊天记录」卡片 + 只读查看器（ChatRecordModal）。
import "./chatRecord.css";
// 聊天背景（按人 / 所有聊天）：**优先级最高、最后加载**。
// 用户自己选的聊天背景必须压过所有主题皮肤（glass/themes/dark/native 等），
// 所以这两个样式表放在主题层之后；聊天背景的 CSS 里还有 #root:not([data-cb-guard])
// 特异性守卫，即使以后有新的皮肤层用更高特异性写 .chat 背景也不会盖掉用户背景。
import "./chatBackground.css";
// 聊天背景面板（xl 弹窗 + 实时预览）。
import "./chatBackgroundModal.css";
// 自定义新消息提示音面板（本机音频列表 + 试听 + 选用）。
import "./messageSound.css";
// 响应式控件尺度：大屏按钮 / 输入 / 键帽随页面宽度分档放大，手机端不变；
// 必须放在所有主题 / 设备 / 收口层之后，否则按钮尺寸会被前面的固定像素规则盖掉。
import "./controls-responsive.css";
// 顺手版聊天页收口层（design-proposal/wechat-familiar）：按主流微信用户的
// 审美重做聊天页，必须排在所有主题 / 皮肤 / 设备 / 响应式层之后。
import "./familiar.css";
import "./familiarLarge.css";
// 侧栏底部快捷栏重构（2026-11-12）：两行等宽网格 + 统一图标底座 + 11px 标签。
// 用户反馈「6 个入口挤成一行、标签互相撞、图标三种样式」，所以放在顺手版之后收口。
import "./dock.css";
// 2026-11-13 三端 UX 十条优化层：按子系统拆文件、最后加载，覆盖前面各皮肤/设备层的固定像素规则。
// ux10-chat：消息状态/断网提示/新消息浮标/手机输入条与聊天菜单/桌面发图入口
// ux10-device：iPad 竖屏双栏 + 平板导航（含触控目标下限）
// ux10-settings：设置分组标题 + 搜索 + 回顶
// ux10-dialogs：应用内确认框 + 收藏页
import "./ux10-chat.css";
import "./ux10-device.css";
import "./ux10-settings.css";
import "./ux10-dialogs.css";
// 拍一拍层：居中灰字 / 新消息入场 / 头像抖动，必须排在所有主题 / 设备 / UX 层之后。
import "./poke.css";
// 节日福利：金币中心的节日卡片 + 节日特效（飘落表情）。
import "./festival.css";
// 互动特效设计系统 2.0：共享 token / 通用 keyframes（必须最后加载，见 design-proposal/effects-v2/DESIGN.md）。
import "./effects.css";
// 2026-11-30 默认主题纯色 / 桌面 D 栏 / 刷新收口层（必须最后）。
import "./v5.css";
// 聊天顶栏主题层：8 套皮肤各自的底色 / 上框浮卡 / 签名线。
// 必须排在 v5 之后，才能接住默认主题的顶栏；聊天壁纸透明度仍由 chatBackground.css 消费 --ch-wall-*。
import "./chatHeaderTheme.css";
// 小众平台适配（车机/手表/TV/游戏机/便携播放器）：最后加载，覆盖所有皮肤层。
import "./niche-platforms.css";
// 全浏览器兼容层 + 折叠屏 + 微信/QQ/鸿蒙/visionOS 等专属微调。
import "./cross-browser.css";
// Paopao 灵动岛网页版：独立应用模式 + 刘海/挖孔屏上的 pill 状态指示。
import "./dynamic-island.css";
import { initInstall } from "./install.ts";
import { initPetAi } from "./petAi.ts";

// 渲染前先套用深浅模式和主题皮肤，避免首屏闪一下默认样式。
applyStoredAppearance();
applyStoredFamiliarScale();
applyStoredTheme();
applyStoredBubbleStyle();
applyStoredChatBackground();
// 再把设备识别结果写到 <html data-*>，让 CSS 在首帧就拿到正确的布局条件。
initDevice();
// 接住浏览器的 beforeinstallprompt / appinstalled，并注册安装所需的 Service Worker。
initInstall();
// 3D 桌宠的 AI 闲聊（本地命令没命中时才走网络）。
initPetAi();
trackMorphOrigin();

createRoot(document.getElementById("root")!).render(<Root />);
