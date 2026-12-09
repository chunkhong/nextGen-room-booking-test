# Admin Combine Room Management - Bug 报告(EVN-281 / EVN-279)

## 汇总

| # | 标题 | 对应用例 | 严重程度(建议) | 状态 |
|---|---|---|---|---|
| BUG-4 | 新建 Combined Room 时选择 Inactive,接口返回 201 但实际保存为 Active | Test 16(原前置步骤) | 中 | 未修复 |
| BUG-3 | 编辑 Combined Room 后无法保存(HTTP 409 type-mismatch) | Test 12 | - | 已撤回(脚本问题) |

> 编号说明: BUG-3 已被下方撤回的条目使用,为避免同一文件中出现两个 BUG-3,新问题编号为 BUG-4。

新建 Room 相关的 BUG-1(照片未保存)/ BUG-2(Room Layout 未保存)见 `bug-reports/Admin-Room-Management-bugs.md`,
在本模块的 Test 8 / Test 1 中同样出现。

---

## BUG-4: 新建 Combined Room 时选择 Inactive,接口返回 201 但实际保存为 Active

**标题(英文)**: Creating a Combined Room with Room Status "Inactive" returns 201, but the room is stored as "active"

- 环境: QA - Admin Portal `https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=rooms`
- API: `https://admin-qa.jp-preprod.ngcom.amway.net/api/combookingas/v1`
- 发现日期: 2026-10-19
- 发现方式: Playwright 自动化 `tests/Admin-Combine-Room-Management.spec.ts` Test 16(新建时直接选择 Inactive 的原前置步骤)

### 复现步骤
1. 进入 Room Booking → Rooms,在某个单个 Room 行点击 "..." → **Combine Room**
2. 点击 **+ Add Adjacent Room**,选择一个同 Facility 的相邻房间
3. 在 **Summary of Combined Rooms** 中将 **Room Status \*** 选择为 **Inactive**(下拉框回显为 Inactive)
4. 添加一条 Room Rate,点击 **Save**
5. 在 Rooms 列表中搜索该 Combined Room,或调用 `GET /resources/{id}` 查询状态

### 期望结果
- Combined Room 保存为 Inactive
- `GET /resources/{id}` 返回 `"status":"inactive"`,列表中显示 Inactive

### 实际结果
- `POST /resources` 返回 **HTTP 201**,请求体中为 `"status":"inactive"`
- 保存后立即查询 `GET /resources/{id}`,返回 **`"status":"active"`**
- 即前端正确提交了 Inactive,接口也返回成功,但后端实际按 Active 保存(选择的状态被忽略)

### 证据(自动化抓包,2026-10-19)
页面发出的创建请求(节选):
```json
{"type":"combined-room","facilityId":"01a0efc2-f37f-73e1-9b17-8f537f09dd20",
 "name":{"en":"AUTO-ROOM-CMB-1792403007373-7 + AUTO-ROOM-CMB-1792403022068-8"},
 "status":"inactive",
 "venueIds":["01a1538b-9ed3-7a39-9089-cb481ba48d51","01a1538b-ca1a-7922-ad11-ff4efedd4376"], ...}
```
- 响应: HTTP 201
- 随后的 `GET /resources/{id}`: `"status":"active"`
- 自动化断言:
  ```
  Expected: "inactive"
  Received: "active"
  ```

### 补充
- 通过列表 "..." → **Deactivate** 停用已存在的 Combined Room 是正常的(Test 17 通过),问题只出现在**新建时**指定状态。
- 与 BUG-2(新建 Room 时 Room Layout 未保存)类似,都是"新建时提交的值被忽略,保存为默认值"。可能是同一类后端问题,建议一并排查。

### 自动化处理
Test 16 的目标是验证 **Activate** 功能,为避免被本 bug 阻塞,前置步骤已改为:先按默认值新建(Active)的 Combined Room,
再通过列表 "..." → Deactivate 停用,然后测试 Activate。
目前没有用例覆盖"新建时选择 Inactive";本 bug 修复后,建议增加一个用例验证新建时的状态是否被保存。

---

## BUG-3(已撤回,2026-10-07)

原标题: 编辑 Combined Room 后无法保存(HTTP 409 type-mismatch)

**撤回原因: 不是系统 bug,是自动化脚本的问题。**

- 自动化 Test 12 没有在详情页点击 Edit,而是直接打开了单个 Room 的编辑页 `/rooms/edit/{id}`。
  在该页面保存 Combined Room 时,前端按 `single-room` 提交,后端返回 409 属于正常的类型校验。
- 用户在 QA 环境手动验证(使用现有 Combined Room):从详情页 "Combined Room Management" 点击右上角 Edit,
  正常跳转到组合房间编辑页 `/rooms/combine/edit/{id}`,修改并保存成功,没有出现 409。
- 已修正 Test 12: 改为从详情页点击 Edit 进入 `/rooms/combine/edit/{id}` 后再删除设备并保存。

