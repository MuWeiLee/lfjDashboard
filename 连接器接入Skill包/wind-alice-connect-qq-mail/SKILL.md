---
name: wind-alice-connect-qq-mail
description: 在 Wind Alice 用户要使用 QQ 邮箱且连接器未连接或授权失效时，由连接器接入主 Skill 调用，说明指定网页的扫码接入并验证邮箱权限。
metadata:
  version: "0.1.0"
  display_name_zh_cn: QQ 邮箱接入说明
  display_name_en: QQ Mail Connection
---

# QQ 邮箱接入

由 `wind-alice-connector-onboarding` 在确认用户选择 QQ 邮箱后调用。当前指定的网页入口为 `https://wx.mail.qq.com/listreadtemplate?name=oauth.html`。

1. 提供“在对话中连接”和“前往连接器”入口。在对话中连接时打开上述网页入口，并引导用户按页面提示扫码、登录和确认授权。
2. 若连接器服务需要生成专属授权链接或会话参数，使用其返回的地址；不要擅自拼接参数或把静态网页登录当作连接器授权。
3. 扫码完成后刷新连接状态，并尝试一次只读取信。只有取得邮件访问权限且调用成功，才反馈“QQ 邮箱已连接”。
4. 若页面只完成 QQ 邮箱网页登录，未向 Wind Alice 回传可用授权，说明尚未完成连接，转到连接器页面提供的其他接入方式。不要假称已接通，也不要索取用户的 QQ 登录密码。
5. 连接成功后继续原先的读信任务；发送邮件仍需确认收件人和内容。

该页面能否直接完成第三方连接器授权仍需实测。本 Skill 按指定入口引导用户，但连接成功必须以连接器服务的状态和只读取信结果为准。
