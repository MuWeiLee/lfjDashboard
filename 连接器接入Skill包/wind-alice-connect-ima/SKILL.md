---
name: wind-alice-connect-ima
description: 在 Wind Alice 用户要访问自己的 ima 知识库且连接器未连接或授权失效时，由连接器接入主 Skill 调用，沿用现有扫码授权链接。
metadata:
  version: "0.1.0"
  display_name_zh_cn: ima 接入说明
  display_name_en: ima Connection
---

# ima 接入

由 `wind-alice-connector-onboarding` 在确认用户需要 ima 知识库后调用。

1. 从 Wind Alice 连接器配置读取当前 ima 授权链接，沿用已实现的扫码登录授权流程。不要在 Skill 中另写一个可能过期的固定链接。
2. 在对话中展示现有链接或二维码；用户也可前往连接器页面完成同一流程。
3. 扫码后等待连接器服务确认授权，刷新连接状态，并对用户有权限的 ima 知识库进行一次只读检查。
4. 可用后继续原先的检索或读取任务；失败时说明扫码、授权或调用停在哪一步。

本 Skill 仅补充对话内的引导，不改变现有 ima 链接、授权页面和回调实现。
