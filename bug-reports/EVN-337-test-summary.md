# EVN-337 Desktop - [ABO] Checkout Page - 测试总结报告

- 环境: QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking`
- 执行日期: 2026-10-20
- 自动化脚本: `tests/NGCOM-EVN-337.spec.ts`(Playwright,project `chromium-ngcom`)
- 测试房间: Jaya Meeting Room (Pinnacle) / Pinnacle Petaling Jaya(付费设备 Monitor ¥200、Standing Mic ¥100;30 分钟 ¥1,100)
- Bug 详情: `bug-reports/EVN-337-bugs.md`

## 1. 结果汇总

**Pass 3 / Fail 5 / Skip 1(共 9 个)**

| # | Function | Test Scenario | Coverage | 结果 | 依据 / 关联 Bug |
|---|---|---|---|---|---|
| 1 | Checkout Review | Review Booking And Order Details On Checkout Page | Positive | **Pass** | 自动化通过。免费设备部分 Blocked(QA 无免费设备数据),只核对了付费设备 |
| 2 | Hold Room | Reach Checkout Page And Hold Room | Positive | **Fail** | 自动化(进入结账页时锁定)通过;30 分钟锁定未挂机等待,依据探测结果(约 5 分钟后释放)判 Fail。BUG-2 |
| 3 | Leave Checkout | Leave Checkout Page Will Not Release Room | Positive | **Fail** | 自动化失败:无离开确认框。离开后立即锁定通过;30 分钟锁定未挂机等待,判 Fail。BUG-1、BUG-2 |
| 4 | Terms And Condition | View Terms And Conditions From Checkout Page | Positive | **Fail** | 自动化失败:点击「利用規約。」无法打开条款,并取消了同意勾选。BUG-4(默认不勾选是正确的,BUG-3 已撤回) |
| 5 | Confirm and Pay | Place Order And Complete Payment Successfully | Positive | **Pass** | 自动化通过(真实付款) |
| 6 | Thank you page | Payment Success And Thank You Page | Positive | **Pass** | 自动化通过。予約ID / 注文ID 与结账页一致 |
| 7 | Thank you page | View Booking in Thank You Page | Positive | **Fail** | 自动化失败:感谢页没有 View Booking 按钮。BUG-5 |
| 8 | Email | Email Received after success payment | Positive | **Fail** | 人工确认未收到邮件(脚本中 skip)。BUG-6 |
| 9 | Payment Failed | Place Order And Payment Failed | Positive | **Skip** | 无法模拟支付失败 |

> TC2 在自动化运行中显示为 passed,但最终结果记为 Fail。脚本里有 "Final result: Fail" 注释说明原因(方案 B),HTML 报告中也能看到。

## 2. 各用例覆盖内容

| # | 自动化验证内容 | 未覆盖 / 说明 |
|---|---|---|
| 1 | 房间名、设施、图片、容量和布局标签;日时、目的、布局、备注、人数、票价、设备名;支付方式区域和新卡选项;房间金额、各设备金额(接口价格)、合计 = 房间 + 设备 | 免费设备(QA 无数据) |
| 2 | 进入结账页后:`GET /resources/{id}/slots` 为 `booked / bookable:false`;重新打开弹窗时时段不可选 | 30 分钟持续锁定(方案 B,未等待) |
| 3 | 点击返回箭头后是否出现离开确认框;离开后立即:时段 `booked` 且弹窗中不可选 | 30 分钟持续锁定(方案 B,未等待) |
| 4 | 「利用規約」默认未勾选,「確認して支払う」在同意前为禁用;点击「利用規約。」是否打开条款(新标签页 / 同页 / 弹窗);返回后支付方式、利用規約、营销邮件勾选是否保持 | — |
| 5 | 选择新卡并点設定する、同意条款、勾选营销邮件、確認して支払う;在 Veritrans 完成付款;跳转到 `/checkout/{id}/success` | — |
| 6 | 感谢页标题、确认邮件提示、房间名;予約ID / 注文ID 与结账页一致 | — |
| 7 | 感谢页有 View Booking,点击后进入预订详情,ID 一致 | — |
| 8 | —(脚本读不到邮箱) | 人工确认 |
| 9 | — | 无法模拟 |

## 3. 执行命令与运行结果

| 运行 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npx tsc --noEmit` | 无报错 |
| 非付款 | `npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0` | TC1、TC2 通过;TC3、TC4 失败;TC5–9 跳过(1.8 分钟) |
| 付款(已批准) | `$env:EVN337_ALLOW_PAYMENT = "1"; npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [5-7]"` | TC5、TC6 通过;TC7 失败(1.3 分钟) |

- 付款用例默认跳过,只有 `EVN337_ALLOW_PAYMENT=1` 时运行(每次产生 1 个已付款预订)。
- 用例改名后的标题与需求 Test Scenario 一致,可以用 `-g "Test Case 2"` 这样的方式只跑单个用例。

## 4. 在 QA 上产生的数据

| 来源 | 予約ID | 注文ID | 日期 / 时段 | 状态 |
|---|---|---|---|---|
| 第 2 步探测 | V1792501538976 | 990027185 | 2026-12-19 14:00–15:00 | 未付款(已释放) |
| TC1 | V1792505839625 | 990027191 | 2026-12-19 14:00–15:00 | 未付款,自动释放 |
| TC2 | V1792505859073 | 990027192 | 2026-12-21 14:00–15:00 | 未付款,自动释放 |
| TC3 | V1792505875881 | 990027193 | 2026-12-23 14:00–15:00 | 未付款,自动释放 |
| TC4 | V1792505898399 | 990027194 | 2026-12-25 14:00–15:00 | 未付款,自动释放 |
| TC5–7 | **V1792507004946** | **990027195** | 2026-12-29 14:00–15:00 | **已付款 ¥2,500,保留在 QA** |

房间均为 Jaya Meeting Room (Pinnacle)。已付款的预订不会自动释放,需要的话可以在「予約一覧」中取消。

## 5. 需要人工确认 / 后续事项

1. **BUG-2(锁定时长)**: 人工复现。进入结账页后不做任何操作,分别在 10 分钟和 30 分钟时确认该时段在弹窗中是否仍不可选。
2. ~~BUG-3(利用規約默认状态)~~: 已确认默认不勾选是正确的,BUG-3 撤回。
3. **BUG-6(邮件)**: 给测试账号配置可接收的邮箱后重新验证 TC8。
4. **TC1 免费设备**: 在 Admin 后台为测试房间添加价格为 0 的设备后,可以补测免费部分。
5. **TC9**: 有会被拒绝的测试卡后,可以改为人工或自动化测试。

## 6. 文件

| 文件 | 说明 |
|---|---|
| `tests/NGCOM-EVN-337.spec.ts` | 9 个用例 |
| `tests/pages/CheckoutPage.ts` | 结账页 page object |
| `tests/data/evn337.data.ts` | 测试数据、文案、各用例最终结果的说明 |
| `tests/helpers/checkoutPayment.ts` | 付款步骤(照搬 `NGCOM-BookAndPay.spec.ts`,原文件未修改) |
| `bug-reports/EVN-337-bugs.md` | BUG-1 ~ BUG-6(BUG-3 已撤回) |
| `.env.example` | 新增 `NGCOM_TEST_CARD_CVV`、`EVN337_ALLOW_PAYMENT` |
| `evn337-run.txt` / `evn337-pay-run.txt` | 两次运行的控制台日志 |
| `test-results/NGCOM-EVN-337-*` | TC3、TC4、TC7 的失败截图、视频、错误上下文 |
