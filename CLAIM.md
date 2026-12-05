# 区域锁 —— 谁在改什么文件，另一个 Agent 看到就别碰

## 占用中的文件/模块

| 时间 | 占用者 | 目标 | 状态 |
|------|--------|------|------|
| （暂无占用） | | | |

## 空闲区域（随便改）

- `app/src/components/` 下的独立新组件
- `app/public/` 下的新资源
- `shared/` 下的新游戏/新数据模型
- `scripts/` 下的独立新脚本
- `server/test/` 下的新测试文件

## 规则

1. 开始改某个文件前，先看上面的"占用中"表
2. 没有占用 → 改第一行表，加上自己的名字 + 时间 + 目标
3. 改完了 → 在表里把那行删掉，或改成 `✅ 完成`
4. **冲突处理**：真的改了同一个文件 → 先 `git pull origin main`，遇到冲突时**人来 review**，不要让 Agent 自动解决冲突

## 使用

Agent 在仓库根目录执行：

```bash
# 声明占用（改文件前先跑）
bash scripts/claim-area.sh "jakewang" "aiPet.ts + pet.css"

# 释放占用（改完了跑）
bash scripts/release-area.sh "jakewang"
```
