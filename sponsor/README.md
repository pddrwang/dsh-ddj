# 打赏二维码放这里

把微信赞赏码 / 支付宝收款码导出成 **PNG/JPG**，命名为：

- `wechat.png`（或 .jpg）
- `alipay.png`（或 .jpg）

工作台会通过 `GET /api/sponsor/qr/<文件名>` 读取并显示；只允许 `.png/.jpg/.jpeg/.webp`，不做任何外发。
图片不要超过 1 MB，也不要包含手机号等个人信息（微信赞赏码本身不含手机号）。

配置在 `~/ddj/sponsor.json`：`qr[].file` 填文件名；`links[]` 填爱发电 / GitHub Sponsors / Ko-fi 等链接。
