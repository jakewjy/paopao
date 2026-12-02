/**
 * 固定验证码 123456 只应该存在于开发 / 演示环境。
 *
 * 生产环境（NODE_ENV=production）默认彻底关闭这条通道：任何公网访客只要猜到
 * 手机号就能登录没有密码的账号，属于可批量接管账号的 P0 漏洞。
 * 如果确实需要在生产机上临时演示，必须显式设置 PAOPAO_DEMO_CODE=1。
 */
export function isDemoCodeEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.PAOPAO_DEMO_CODE === "1") return true;
  if (env.PAOPAO_DEMO_CODE === "0") return false;
  return env.NODE_ENV !== "production";
}
