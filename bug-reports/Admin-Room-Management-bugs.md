# Admin Room Management - Bug 报告(1.1 Admin Room Management)

- 环境: QA - Admin Portal `https://admin-qa.jp-preprod.amway.net/en-us/affiliate/booking?tab=rooms`
- API: `https://admin-qa.jp-preprod.amway.net/api/combookingas/v1`
- 发现日期: 2026-10-02
- 发现方式: Playwright 自动化 `tests/Admin-Room-Management.spec.ts`,并经手动操作复现
- 浏览器: Chromium(自动化)/ 手动操作

| # | 标题 | 对应用例 | 严重程度(建议) |
|---|---|---|---|
| BUG-1 | 新建 Room 时上传的照片不会被保存 | Test 3 | 高 |
| BUG-2 | 新建 Room 时选择的 Room Layout 未被保存,详情页显示为 Theater | Test 10 | 中 |
| BUG-3 | 新建 Room 保存失败: POST /resources 返回 400 combookingas-validation-failed(所有 Facility) | 所有需要新建 Room 的用例 | 高(阻塞) |

---

## BUG-3: 新建 Room 无法保存(HTTP 400 combookingas-validation-failed)

**标题(英文)**: Add Room cannot be saved — POST /resources returns 400 "combookingas-validation-failed" for every facility

**发现日期**: 2026-10-07(约 15:30 起;同日约 15:20 之前同样的操作仍返回 201)

**严重程度(建议)**: 高 / 阻塞。Admin 无法新建任何 Room,也阻塞了所有需要新建 Room 的自动化用例。

### 复现步骤
1. 进入 Room Booking → Rooms → **Add New Room**
2. 填写必填项(Room Name、Description、Facility、Room Status、Room Type、Maximum Capacity、Square Footage、Room Layout、Cleaning & Maintenance Duration)
3. 添加一条 Room Rate
4. 点击 **Save**

### 预期结果
Room 创建成功(`POST /resources` 返回 201),出现在 Rooms 列表中。

### 实际结果
- `POST /resources` 返回 **400**,页面无法保存:
  ```json
  {"code":"combookingas-validation-failed","detail":"Request validation failed.","title":"Bad Request"}
  ```
- 响应中**没有** `subDetails`,无法知道是哪个字段不通过
- Facility `PJ8 Tower` 与 `Amway PJ HQ` 都一样;用户手动在多个 Facility 下操作也都无法保存

### 证据(自动化抓包,2026-10-07)
页面发出的请求体(与 10/2 返回 201 的请求结构一致):
```json
{"type":"single-room","facilityId":"01a0efc2-f37f-73e1-9b17-8f537f09dd20","status":"active",
 "venue":{"name":{"en":"AUTO-ROOM-CMB-1791358529206-1"},"description":{"en":"Created by Playwright Room Management"},
          "remark":{"en":""},"floorArea":100,"images":[],"roomType":"meeting-room","layout":["Conference"]},
 "maximumCapacity":10,"features":[],"equipment":[],
 "ratePlans":[{"name":{"en":"Weekday"},"applies":{"type":"weekdays","days":["Mon","Tue","Wed","Thu","Fri"]},
               "startTime":"10:00","endTime":"21:00",
               "pricing":{"type":"base-plus-increment","baseDurationMinutes":0,"basePrice":0,"incrementMinutes":30,"incrementPrice":1000}}],
 "maintenanceWindowMinutes":30}
```
在浏览器中以相同请求头重放该请求,并逐项修改字段(均仍为 400 validation-failed):
- 原样重放;去掉 / 清空 ratePlans;ratePlans 改为 baseDuration 30 / basePrice 1000
- 去掉 layout、改为 `["Theater"]`;去掉 remark、remark 非空;去掉 images
- 去掉 status、改为 `inactive`;maintenanceWindowMinutes 改为 60;roomType 改为其他值;name / description 增加 `ja`

只有删除必填字段时才返回具体错误(`combookingas-missing-required-field`,如 `venue.description is required`),
说明请求体中各必填字段都存在,但后端对其中某个**值**的校验失败且未返回原因。

### 备注
- 同日下午较早时间(Admin-Combine-Room-Management Test 14 / 17 运行时)同样的 UI 操作仍能成功创建 Room,
  推测为 QA 环境部署或校验规则变更引起(未确认,需 Dev 查看 15:20–15:30 前后的部署 / 后端日志)。
- 后端日志定位用的 timestamp: `2026-10-07T07:35:39.110Z`、`2026-10-07T08:04:27.564Z`。

---

## BUG-1: 新建 Room 时上传的照片不会被保存

**标题(英文)**: Room photos uploaded on Add Room are not saved; images is empty after creation

**对应用例**: 1.1 Admin Room Management - 3. Upload Room Photos Within Size Format And Count Limits

**严重程度(建议)**: 高。新建 Room 的照片全部丢失,系统没有任何报错提示,用户只能再进 Edit 页面重新上传。

### 前置条件
- 已用 Admin 账号登录 Admin Portal
- 准备 1~4 张 JPG / PNG 图片(小于 5MB,自动化使用页面建议尺寸 1002 x 400)

### 复现步骤
1. 进入 Room Booking → Rooms → **Add New Room**
2. 填写必填项:Room Name、Facility(如 `PJ8 Tower`)、Room Type、Maximum Capacity、Square Footage、Room Layout、Cleaning & Maintenance Duration
3. 在 Room Thumbnail(s) 上传 1~4 张照片,确认显示 "Uploaded N/4 photos" 和缩略图
4. 添加一条 Room Rate
5. 点击 **Save**
6. 打开该 Room 的详情页,或回到 Rooms 列表查看缩略图

### 预期结果
- 详情页的 Room Thumbnail(s) 显示上传的照片,顺序与上传顺序一致
- Rooms 列表中该 Room 的缩略图为第一张照片
- `GET /resources/{id}` 返回的 `images` 包含全部上传的照片

### 实际结果
- 详情页和列表只显示默认的 "无图片" 占位图
- `GET /resources/{id}` 返回 `"images": []`
- 保存成功,页面没有任何错误提示

### 对比(Edit 页面正常)
- 对**同一个 Room** 进入 Edit 页面上传照片并 Save,照片能正常保存并在详情页显示
- 手动创建的 Room `ji` 也是同样情况(经用户确认):新建时上传的照片没有保存,后来通过编辑再上传才有图
  - 后端数据:`createdAt 2026-10-02T08:49:48Z`,照片随 `updatedAt 2026-10-02T09:09:47Z` 的更新才出现

### 证据(自动化抓包,2026-10-02)
以下 Room 均为自动化测试数据,测试结束后已被清理,ID 仅供开发对照日志使用。

1. 前端申请上传地址:`POST /public-uploads` → **201**,返回 `uploadId = 01a0fce0-e911-778a-b788-8acdea76f632`
2. 浏览器上传照片到 S3:`PUT https://combookingds-jpn-qa-booking.s3.ap-northeast-1.amazonaws.com/assets/combookingds/resource/01a0fce0-....jpg` → **200**
3. 点击 Save:`POST /resources` → **201**,请求体中**已包含**照片:
   ```json
   "venue": {
     "name": { "en": "AUTO-ROOM-RM-1790948987022-1" },
     "floorArea": 100,
     "images": [{ "uploadId": "01a0fce0-e911-778a-b788-8acdea76f632" }],
     "roomType": "meeting-room",
     "layout": ["Conference"]
   }
   ```
4. 保存后查询:`GET /resources/{id}` → `"images": []`
5. 对比:同一个 Room 在 Edit 页面上传照片并保存后,`GET /resources/{id}` 返回:
   ```json
   "images": [{ "uploadId": "01a0fce3-dd1a-7afc-b428-cd8922ad07f4",
                "imageUrl": "https://ngcom.qa.amway.co.jp/assets/combookingds/resource/01a0fce3-dd1a-7afc-b428-cd8922ad07f4.png" }]
   ```

已排除的脚本原因:改用真实尺寸图片(1002 x 400)、改为逐张上传并确认每张 S3 PUT 返回 200、保存前等待上传完成,结果都一样。

### 初步分析(待开发确认)
- 照片已成功上传到 S3,前端也在 `POST /resources` 的 `venue.images` 中提交了 uploadId,但后端返回 201 后没有保存照片。
- 推测:后端创建接口没有处理 `venue.images`;或者前后端约定的字段位置不一致,即创建和更新时 images 放在不同位置。

### 自动化处理
`Test 3` 保持失败,不绕过,失败信息为 `[系统 bug] 新建 Room 时上传了 4 张照片(已提交给后端),但保存后 images 为 0 张`。HTML 报告附件 `create-room-images` 中对比了"前端提交的 images"和"后端保存的 images"。

---

## BUG-2: 新建 Room 时选择的 Room Layout 未被保存,详情页显示为 Theater

**标题(英文)**: Room Layout selected on Add Room is not saved; Room Detail always shows "Theater"

**对应用例**: 1.1 Admin Room Management - 10. View Existing Room Details(Test 5 的截图中也出现同样现象)

**严重程度(建议)**: 中。Room Layout 信息错误,会误导预约者对会议室布局的判断。

### 前置条件
- 已用 Admin 账号登录 Admin Portal

### 复现步骤
1. 进入 Room Booking → Rooms → **Add New Room**
2. 填写必填项,其中 **Room Layout 选择 `Conference`**,确认下拉框显示 Conference
3. 添加一条 Room Rate,点击 **Save**
4. 从 Rooms 列表点击该 Room,进入详情页

### 预期结果
详情页 Room Details 中显示 `Room Layout: Conference`

### 实际结果
详情页显示 `Room Layout: Theater`(多次运行结果一致)

### 证据(自动化抓包,2026-10-02)
1. 保存前 Room Layout 下拉框的值已确认为 `Conference`
2. `POST /resources` 请求体中为 `"venue": { ..., "layout": ["Conference"] }`,前端提交的值正确
3. 保存后详情页文本:`... Room Layout Theater Cleaning & Maintenance Duration 30 mins ...`
4. 补充观察:`GET /resources/{id}` 和 `GET /resources/{id}/venues` 的返回中都**没有 layout 字段**。推测(待确认):后端没有保存 layout,详情页显示的是默认值 Theater。

### 初步分析(待开发确认)
前端提交的值正确,问题在后端保存或回显:后端可能没有保存 `venue.layout`,或者读取接口没有返回该字段,前端因此显示默认值 Theater。

### 自动化处理
`Test 10` 保持失败,不绕过。布局检查失败后,其余检查继续执行(房间名、Facility、Room Type、描述、设备、Room Rate、只读模式均通过),失败信息为 `[系统 bug] 创建时选择的 Room Layout 为 Conference,详情页显示的 Layout 与之不一致`。

---

## 附: 自动化复现命令
```powershell
& C:\Users\User\nodejs\node.exe node_modules\@playwright\test\cli.js test tests/Admin-Room-Management.spec.ts --project=chromium-admin --no-deps --workers=1 --retries=0 --reporter=list,html -g "3. Upload Room Photos|10. View Existing"
```
运行后用 `npx playwright show-report` 查看截图、视频和附件。
