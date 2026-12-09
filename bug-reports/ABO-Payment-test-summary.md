# ABO Payment Module - Automation Report (TC1–TC31,不含 TC7)

- 环境: Amway Japan QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking`(未访问 Production)
- 执行日期: 2026-11-03 ~ 2026-11-04
- 自动化脚本: `tests/NGCOM-EVN-PAYMENT.spec.ts`(project `chromium-ngcom`,复用 `ngcom-setup` 登录态)
- 测试房间: Jaya Meeting Room (Pinnacle),¥1,100 / 30 分钟
- 测试卡(只保存在 `.env`): Low Risk = 账户已保存卡 VISA `**11`;Medium Risk 1 / 2 =「Use Another Card」输入
- Bug 详情: `bug-reports/ABO-Payment-bugs.md`

## 1. 总体统计

| 项目 | 数量 |
|---|---|
| 原始 Test Cases | 30(TC7 不在手工测试表中,已删除;编号保持不变,不重新编号) |
| 创建的 Playwright Tests | 30(`--list` 确认,无遗漏、无重复) |
| Passed | 15 |
| Failed | 12(TC14 / TC18 为约定结果 Fail;TC24 特殊字符未被拦截;其余 9 个为产品问题,其中 7 个为 PAY-BUG-1)|
| Skipped / Blocked | 3(TC15 / TC16 / TC19)|

> 三个阶段分开说明: **30 个 TC 全部编写**;**25 个在 QA 实际执行**(TC14 / TC15 / TC16 / TC18 / TC19 未执行);**15 个 Passed**。
> Playwright 没有 Blocked 状态: 3 个 Blocked 用例在报告中显示为 skipped,并附 `BLOCKED` 标注说明原因。TC14 / TC18 在报告中显示为 failed,附 `Final result: Fail` 标注。
> 2026-12-08 按手工测试表调整: 删除 TC7;TC18 改为 Fail(Unable to test);TC24 改为 Fail(特殊字符未被拦截)。

## 2. 每个测试用例的执行结果

| TC | Test Case | 类型 | Status | Remark |
|---|---|---|---|---|
| TC1 | View Available Payment Methods | Positive | **Passed** | 接口返回 CREDIT_DEBIT_CARD、JP_AJ_GUARANTEE(不可用 ERR_ACTIVE_ORDER),页面与接口一致 |
| TC2 | Select Payment Method And Display Form | Positive | **Passed** | 两种卡选项切换正确,显示对应说明与 設定する |
| TC3 | Retain Selected Payment Method | Positive | **Passed** | 离开再返回,保持「新しいカードで支払う」 |
| TC4 | Prevent Proceeding Without Payment Method | Positive | **Passed** | 未设定时「確認して支払う」禁用,无 place-order 请求 |
| TC5 | Payment Gateway Unavailable | Positive | **Failed** | 网关故障时 60 秒内无错误提示(PAY-BUG-2);无扣款、可改用其他方式 |
| TC6 | Payment Method Loading Failure | Positive | **Passed** | 接口 500 时显示错误状态与 Retry,无法付款 |
| TC8 | Switch Method Before Confirming | Positive | **Passed** | 前一方式状态未残留 |
| TC9 | Switch Method After Gateway Redirect | Negative | **Failed** | 跳转到购物车 `/checkout`(PAY-BUG-1)。EVN-569 |
| TC10 | Retry With New Method After Failure | 未指定 | **Failed** | 重新付款跳转到 `/checkout`(PAY-BUG-1) |
| TC11 | Complete Payment With Valid Card | Positive | **Passed** | payStatus = paid(之后已取消退款) |
| TC12 | Reject Invalid Card Number | Negative | **Passed** | 显示「Invalid card number」,无法进入确认页 |
| TC13 | Reject Expired Card | Negative | **Failed** | 01/20 未被拦截,可进入确认页;最终失败、无扣款(PAY-BUG-4)。EVN-569 |
| TC14 | Block An Unsupported Card Type | Negative | **Fail** | Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT(不在 QA 执行,脚本直接记为失败) |
| TC15 | Handle A Card Decline Caused By An Incorrect CVV | Negative | **Blocked** | Not able to verify in QA, as we are using test data, any CVV will pass。需要会因 CVV 错误拒付的测试卡 |
| TC16 | Insufficient Funds Failure | Negative | **Blocked** | 无余额不足测试卡 |
| TC17 | Card Blocked / Flagged By Bank | Negative | **Passed** | 通用提示,未泄露卡资料,无扣款 |
| TC18 | Missing / Expired Verification | 未指定 | **Fail** | Unable to test:QA 无法构造「未收到 / 已过期的验证码」(3-D Secure 为 dummy 页面,只有 OK 按钮)。不在 QA 执行,脚本直接记为失败 |
| TC19 | Session About To Expire | 未指定 | **Blocked** | QA 无法构造即将过期的会话 |
| TC20 | Prevent Duplicate Submission | Positive | **Passed** | 连点 3 次:网关 1 次请求,成功交易 1 笔 |
| TC21 | Same Order In Two Sessions | Positive | **Passed** | 第二个会话显示「支払い処理を実行中です」,成功交易 1 笔 |
| TC22 | Required Fields Empty | Positive | **Passed** | 任一字段为空均无法进入确认页 |
| TC23 | Invalid Characters In Numeric Fields | Negative | **Passed** | 卡号 / 有效期 / CVV 逐个填入字母和符号后提交,三项都被拦截:卡号显示「Invalid card number」,有效期 / CVV 字段标红(无文字);未进入确认页,无付款 |
| TC24 | Cardholder Name Validation | Negative | **Fail** | 长度限制生效(maxlength 45,输入 60 字只保留 45);但特殊字符 `<>!@#$%` 被原样接受、无错误提示,没有被拦截(归 Payment Team 控制) |
| TC25 | Order Already Settled Elsewhere | Negative | **Passed** | 再付款 place-order 返回 500 被拒,成功交易保持 1 笔 |
| TC26 | Cancelled / Voided Order | 未指定 | **Passed** | 另一会话付款并取消后,原页面再付款 place-order 返回 500 被拒,无新的成功交易(付款已取消退款) |
| TC27 | Failure Reason On Retry Page | Negative | **Failed** | 失败后点击「支払いを再試行」→「確認して支払う」进入重新付款页面时跳转到购物车 `/checkout`(PAY-BUG-1),页面没有显示原始失败原因;接口 `latestTxnFailureReason` 为空。EVN-569 |
| TC28 | Retry With Same Method | Positive | **Failed** | 跳转到 `/checkout`(PAY-BUG-1)。EVN-569 |
| TC29 | Retry With Different Method | Positive | **Failed** | 跳转到 `/checkout`(PAY-BUG-1)。EVN-569 |
| TC30 | Retry Of Order Paid Elsewhere | Negative | **Failed** | 前置步骤跳转到 `/checkout`(PAY-BUG-1),场景无法到达。EVN-569 |
| TC31 | No Duplicate Records After Retries | 未指定 | **Failed** | 第二次付款即跳转到 `/checkout`(PAY-BUG-1) |

## 3. 文件修改报告

| 文件 | 新建 / 修改 | 原因 |
|---|---|---|
| `tests/NGCOM-EVN-PAYMENT.spec.ts` | 新建 | 31 个独立 Playwright Test |
| `tests/data/payment.data.ts` | 新建 | 原始 TC 元数据、页面文案、Blocked 原因;卡资料只读 `.env` |
| `tests/pages/VeritransPopPage.ts` | 新建(POM) | Veritrans 付款弹窗 |
| `tests/helpers/paymentFlow.ts` | 新建 | 付款流程 / 付款记录 API / 清理。复用 CheckoutPage、BookingPage、RoomDetailPage、RoomRateApi、BookingDetailApi、cancelOwnBooking、findOwnBookingId |
| `bug-reports/ABO-Payment-bugs.md` | 新建 | Bug 报告 |
| `bug-reports/ABO-Payment-test-summary.md` | 新建 | 本报告 |
| `utils/ngcomLogin.ts` | **修改(公共 Helper)** | QA 未登录页按钮改为日文「ログイン」,原代码无法登录。只多匹配一个按钮名称;其他模块未回归验证 |
| `.env` / `.env.example` | 修改 | 新增 `NGCOM_CARD_*` 变量(`.env` 不提交) |
| `README.md` | 修改 | 3.5 节表格增加本模块一行 |
| `playwright.config.ts` | 未修改 | `NGCOM-*.spec.ts` 已被 `chromium-ngcom` 匹配 |

## 4. 测试可行性报告

- **已在 QA 执行**: TC1–TC6、TC8–TC13、TC17、TC20–TC31(25 个)
- **被产品 Bug 阻断(修复后直接重跑)**: TC9、TC10、TC27–TC31(PAY-BUG-1)
- **需要特殊 QA 数据**: TC16(`NGCOM_CARD_INSUFFICIENT_FUNDS`)
- **需要在 UAT 确认**: TC14(结果记为 Fail: Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT)
- **Unable to test(记为 Fail)**: TC18(QA 无法构造未收到 / 已过期的验证码)
- **需要 Payment Team 支持**: TC15(会因 CVV 错误拒付的测试卡)、TC16、TC24(持卡人姓名特殊字符校验)、Medium Risk 卡 2 在 QA 付款成功的确认
- **当前无法在 QA 执行(Blocked)**: TC15(Not able to verify in QA, as we are using test data, any CVV will pass)、TC16、TC19(需要可配置的短会话超时)
- **模拟方式**: TC5(page.route 中断 Veritrans)、TC6(付款方式接口 500)

## 5. QA 数据

- 成功付款(含排查)全部已由 ABO 取消并全额退款(交易 `VOID`,payStatus `cancelled`),由维护脚本逐笔确认
- 未付款的待付款预订约 35 个(Booking Purpose `AUTO-PAYMENT ...`),ABO 无法取消,报告中标为 `CLEANUP NEEDED`

## 6. 执行命令(PowerShell)

```powershell
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --list

# 不产生付款
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case (1|2|3|4|6|8|12|14|16|18|19|22|23|24):"
# 失败付款(Medium Risk,不扣款)
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case (5|13|15|17|27):"
# 真实付款(Low Risk,afterEach 取消并退款)
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case (9|10|11|20|21|25|26|28|29|30|31):"
```

`--workers=1` 必须指定(共享同一 ABO 账号);`--retries=0` 避免自动重复付款。

