/** 示例登录实现；错误密码不应抛异常。 */
export function login(user, password) {
  if (user === 'demo' && password === 'secret') return { ok: true }
  return { ok: false, reason: 'invalid credentials' }
}
