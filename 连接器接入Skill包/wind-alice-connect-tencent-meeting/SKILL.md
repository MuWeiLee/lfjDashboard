---
name: wind-alice-connect-tencent-meeting
description: 在 Wind Alice 用户要访问自己的腾讯会议且连接器未连接或授权失效时，由连接器接入主 Skill 调用，说明扫码 OAuth 登录和连接验证。
metadata:
  version: "0.1.0"
  display_name_zh_cn: 腾讯会议接入说明
  display_name_en: Tencent Meeting Connection
---

# 腾讯会议接入

由 `wind-alice-connector-onboarding` 在确认用户需要连接腾讯会议后调用。

1. 提示用户连接腾讯会议后才能读取自己的会议数据。提供“在对话中连接”和“前往连接器”入口。
2. 对话中连接时，通过连接器服务发起本次扫码 OAuth 流程，展示其返回的二维码或登录入口。用户可见的登录页为 `https://meeting.tencent.com/qrcode-login.html`。若当前环境支持 CLI 认证，可展示连接器服务配置的 CLI 路径及步骤。
3. 提醒用户在手机端扫码并确认授权。等待连接器服务返回授权结果，不因用户仅说“完成了”就判定成功。
4. 刷新状态并执行一次只读会议列表检查。若授权成功但读取失败，分别说明两种状态并保留重试入口。
5. 连接可用后继续用户原先的查看会议任务。

若连接器服务无法生成本次授权会话，只提供前往连接器的入口，不把静态登录页当作已完成的连接。Skill 不索取 API Token 或账号密码。
