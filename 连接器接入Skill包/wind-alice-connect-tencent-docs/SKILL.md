---
name: wind-alice-connect-tencent-docs
description: 在 Wind Alice 用户要访问自己的腾讯文档且连接器未连接或授权失效时，由连接器接入主 Skill 调用，说明 docs.qq.com/oauth 扫码 OAuth 登录。
metadata:
  version: "0.1.0"
  display_name_zh_cn: 腾讯文档接入说明
  display_name_en: Tencent Docs Connection
---

# 腾讯文档接入

由 `wind-alice-connector-onboarding` 在确认用户需要腾讯文档后调用。

1. 通过连接器服务发起扫码 OAuth 授权，向用户展示本次授权链接或二维码。登录入口为 `https://docs.qq.com/oauth`；实际授权地址以连接器服务为本次会话生成的地址为准。
2. 提示用户扫码登录，并在腾讯文档页面确认 Wind Alice 所需权限。用户可以在对话中连接，也可以前往连接器页面完成。
3. 等待授权回调并刷新状态。授权完成后执行一次只读文档列表或指定文档读取检查，确认账号权限可用。
4. 可用后继续用户原先的读取任务。若用户原任务包含编辑或创建，连接完成后再核对目标文档与操作内容。

不要以腾讯文档网页登录成功替代连接器授权检查，也不要要求用户在对话里粘贴 Token。
