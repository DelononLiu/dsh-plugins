# AI 项目示例

用于验证强治理 Task 工作流的最小工程。

```sh
cd eval/ai-project-example
node --test tests/auth.test.mjs
```

在 DSH 中把该目录作为工作区后：

```text
/task check T0001-login-fix
/task submit T0001-login-fix
/task approve T0001-login-fix      # spec-review → ready
/task start T0001-login-fix        # ready → executing
/task review T0001-login-fix
/task approve T0001-login-fix      # br-review → merged
/task close T0001-login-fix
```
