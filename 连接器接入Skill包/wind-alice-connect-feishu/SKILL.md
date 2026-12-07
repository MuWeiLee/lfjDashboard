---
name: wind-alice-connect-feishu
description: 在 Wind Alice 用户要访问自己的飞书文档且连接器未连接或授权失效时，由连接器接入主 Skill 调用，沿用现有飞书授权链接并检查连接状态。
metadata:
  version: "0.1.0"
  display_name_zh_cn: 飞书接入说明
  display_name_en: Feishu Connection
---

# 飞书接入

由 `wind-alice-connector-onboarding` 在确认用户需要飞书后调用。

1. 从 Wind Alice 连接器配置读取当前飞书授权链接，沿用现有接入方式。不要将竞品跳转地址写入 Wind Alice 的 Skill。
2. 提供“在对话中连接”和“前往连接器”入口。对话中展示连接器服务返回的本次授权链接，并提示用户在飞书页面确认授权。
3. 等待连接器服务返回结果，刷新状态，做一次用户有权限的文档只读检查。
4. 连接可用后继续原先的飞书文档任务；需要编辑或创建时，先核对目标文档和内容。

若当前配置没有可用链接，转到连接器页面说明状态，不编造授权地址。
