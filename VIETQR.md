# Thanh toán VietQR theo đơn với SePay

Hướng dẫn dành cho chủ shop chạy PowerShell tại thư mục `SHOP`. Bắt đầu với một đơn do chính bạn tạo. **Chưa chuyển tiền** cho đến khi đã kiểm tra đúng máy chủ, ngân hàng, người nhận, số tiền và kết quả gửi thử webhook.

## 1. Hiểu đúng phiên bản shop đang chạy

- Website đầy đủ là HTML, CSS và JavaScript trong `web/`, gọi API Worker trong `worker/`. Để thử trên Windows, Node.js chạy `scripts/preview.mjs`. Các trang HTML ở thư mục gốc chỉ dùng xem tĩnh.
- Máy chủ tính lại giá, tồn kho và giảm giá, tạo mã `DH` kèm **14 chữ số** rồi giữ hàng theo luồng cũ. Mở lại đơn sẽ dùng đúng mã đó. QR lấy số tiền cuối cùng bằng VND và nội dung là mã đơn. Mã chuyển khoản khác mã voucher.
- Đơn VietQR đi qua `POST /api/account/orders`. SePay gửi tiền vào qua `POST /api/webhooks/sepay`. Trang thanh toán kiểm tra đơn của tài khoản đang đăng nhập mỗi 4 giây khi tab đang mở. Trạng thái thanh toán đổi từ `PENDING` sang `PAID`. Trạng thái nghiệp vụ cũ vẫn dùng `pending`, `paid`, `completed`… để giữ tương thích với Admin.
- Chỉ xác nhận thu tiền tự động. Việc mua hàng từ nhà cung cấp, giao tài khoản và hoàn tiền ngân hàng vẫn cần chủ shop xử lý. **Ví xu và nút xác nhận thử chỉ dành cho đơn thử nghiệm**. Đừng giao hàng thật cho đơn thử.
- **Local lưu tài khoản, kho của phiên, đơn và dấu chống trùng trong RAM.** Tải lại trang được. Khi tắt hoặc chạy lại tiến trình, dữ liệu phiên đó sẽ mất. Chốt cấu hình trước khi tạo đơn. Không chia sẻ đường dẫn thử nghiệm cho khách thật.

## 2. Đăng ký SePay và liên kết ngân hàng

1. Mở [trang đăng ký SePay](https://my.sepay.vn/register), chọn loại tài khoản phù hợp, điền thông tin liên hệ và xác minh số điện thoại theo hướng dẫn. Xem gói dịch vụ và chi phí trước khi đăng ký. Có thể tham khảo [các bước đăng ký](https://docs.sepay.vn/dang-ky-sepay.html).
2. Đăng nhập [SePay](https://my.sepay.vn/), vào phần tài khoản ngân hàng, chọn thêm tài khoản rồi chọn ngân hàng và loại tài khoản. Ưu tiên kết nối API chính thức nếu ngân hàng hỗ trợ. Thực hiện xác thực theo [hướng dẫn riêng của ngân hàng](https://docs.sepay.vn/them-tai-khoan-ngan-hang.html). Chỉ nhập thông tin đăng nhập ngân hàng trên app hoặc trang chính thức của ngân hàng. Không lưu mật khẩu hay OTP trong shop.
3. Kiểm tra tài khoản đã kết nối và nhận được biến động **tiền vào**. Dùng tài khoản VND có số tài khoản bằng chữ số, hiện đúng trong `accountNumber` của giao dịch SePay. Luồng hiện tại chưa xử lý biệt danh hay số tài khoản ảo nằm riêng trong `subAccount`.
4. Trong **Công ty → Cấu hình chung**, nếu bật nhận diện mã thanh toán, thêm cấu trúc tiền tố `DH`, hậu tố số nguyên, độ dài tối thiểu và tối đa cùng bằng `14`. Tránh cấu hình khác bắt một đoạn ngắn hơn của cùng mã. Xem [cấu trúc mã của SePay](https://docs.sepay.vn/cau-hinh-chung.html). Shop cũng đọc `content` khi trường `code` trống.

## 3. Lấy địa chỉ HTTPS để khai báo với SePay

Ví dụ dùng **cổng 8003** để giữ nguyên các tiến trình trên 8001 và 8002. Chọn một cổng trống và dùng thống nhất. Mở cửa sổ PowerShell thứ nhất.

```powershell
ngrok version
ngrok config check
ngrok http http://127.0.0.1:8003 --inspect=false
```

Giữ cửa sổ này mở. Nếu ngrok báo domain đang sử dụng, hãy kiểm tra tunnel hiện có. Khi có thể ngừng chia sẻ link cũ, dừng **riêng ngrok cũ** bằng Ctrl+C tại cửa sổ chạy nó rồi chạy lại lệnh trên. Đừng dừng máy chủ có đơn đang chờ. Có thể dùng chính cổng 8002 sau khi đã xử lý xong dữ liệu phiên đó và chạy lại bản mới ở cổng 8002.

Trong PowerShell thứ hai, lấy đúng đường dẫn ứng với cổng cần thử.

```powershell
$port = 8003
$tunnels = (Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels').tunnels
$tunnels | Select-Object public_url, @{Name="Local";Expression={$_.config.addr}}
$origin = ($tunnels | Where-Object { $_.config.addr -eq "http://127.0.0.1:$port" -and $_.public_url -like "https://*" } | Select-Object -First 1).public_url
if (-not $origin) { throw "Chưa tìm thấy tunnel HTTPS tới cổng $port" }
$webhook = "$origin/api/webhooks/sepay"
$webhook
```

Sao chép **toàn bộ** giá trị `$webhook`. Nếu ngrok cấp `https://ten-shop.ngrok-free.dev` thì URL cần nhập là `https://ten-shop.ngrok-free.dev/api/webhooks/sepay`. Mỗi khi domain thay đổi, cập nhật URL bên SePay và tham số `--public-origin` trước khi tạo đơn mới. Xem [API cục bộ của ngrok](https://ngrok.com/docs/gateway/agent/api).

## 4. Tạo webhook và lấy khóa

1. Trong SePay, vào **Webhooks → Thêm webhook**. Đặt tên dễ nhận biết, chẳng hạn `SHOP local`. Chọn sự kiện **Có tiền vào** và dán `$webhook`. Phương thức là `POST` với dữ liệu JSON.
2. Chỉ chọn tài khoản vừa liên kết. Lần thử đầu có thể để trống bộ lọc mã để dễ chẩn đoán. Khi xác nhận xong, nếu cần lọc thì chọn tiền tố `DH` theo bước 2.
3. Ở **Bảo mật**, chọn **HMAC-SHA256**. Tạo Secret Key ngẫu nhiên dài tối thiểu 32 ký tự. Sao chép ngay vào nơi giữ bí mật an toàn và biến `SEPAY_WEBHOOK_SECRET` ở bước 5. Nếu tự tạo, có thể chạy `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` trên máy riêng rồi điền cùng một chuỗi vào hai nơi. Không gửi khóa vào chat hoặc nhập vào biểu mẫu cấu hình thử trong Admin.
4. Bật gửi lại khi máy chủ trả mã ngoài 200–299, bật cảnh báo lỗi và lưu. Xem [hướng dẫn webhook](https://docs.sepay.vn/tich-hop-webhooks.html) và [xác thực HMAC của SePay](https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc). Nếu dịch vụ yêu cầu thử trước khi lưu, khởi động máy chủ theo bước 5–6 với khóa trong biểu mẫu trước khi bấm gửi thử.
5. Giữ **khóa riêng** cho môi trường thử và môi trường thật. Không để webhook của chế độ mô phỏng dùng khóa hoặc địa chỉ của shop thật. Không dùng API key RoboticVN, token ngrok hay API token truy vấn giao dịch SePay làm khóa webhook.

## 5. Điền biến môi trường

Tại thư mục gốc, giữ nguyên `.env.local` và mọi khóa hiện có. Lệnh dưới đây chỉ sao chép khi chưa có `.env`.

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
notepad.exe .env
```

Nếu tệp đã có sẵn thì chỉ thêm hoặc sửa các biến cần thiết, mỗi biến một dòng. Vị trí dưới đây dựa trên [tệp mẫu](.env.example). Máy chủ ưu tiên biến hệ thống, tiếp đến `.env.local`, sau đó `.env`. Một dòng trống cùng tên trong `.env.local` cũng có thể che giá trị trong `.env`.

| Dòng | Tên biến | Giá trị cần điền |
| --- | --- | --- |
| 8 | `VIETQR_ENABLED` | Đặt `true` sau khi điền đủ các dòng dưới. `false` giữ chế độ thử cũ. |
| 10 | `VIETQR_BANK_ID` | Mã BIN hoặc mã viết tắt được VietQR hỗ trợ. Ví dụ `VCB` cho Vietcombank. Đối chiếu trong [danh sách ngân hàng VietQR](https://api.vietqr.io/v2/banks). |
| 12 | `VIETQR_ACCOUNT_NO` | Số tài khoản nhận tiền trong ứng dụng ngân hàng, khớp `accountNumber` của SePay. Giữ các số 0 đầu, tối đa 19 chữ số, bỏ dấu cách. Không dùng số thẻ. |
| 14 | `VIETQR_ACCOUNT_NAME` | Tên chủ tài khoản theo ngân hàng. Có thể ghi trong ngoặc kép như `"NGUYEN VAN A"`. Đây là chữ in trên ảnh, vẫn cần kiểm tra người thụ hưởng trong app. |
| 16 | `SEPAY_GATEWAY` | Tên ngân hàng đúng theo trường `gateway` trong JSON của SePay, ví dụ `Vietcombank`. Xem [mẫu dữ liệu](https://developer.sepay.vn/vi/sepay-webhooks/tich-hop-webhook) và đối chiếu với nhật ký của đúng tài khoản. Mã `VCB` ở dòng 10 có thể khác giá trị dòng này. |
| 18 | `SEPAY_WEBHOOK_SECRET` | Secret Key của bước 4. Dán nguyên văn vào giữa dấu ngoặc kép. Chỉ dùng trên máy chủ. |

Dòng 3–5 dành cho Google OAuth, email Google quản trị và nhà cung cấp RoboticVN. Giữ cấu hình đã có trong `.env.local`. Dòng 21 là cổng mặc định, tham số `--port` sẽ được ưu tiên. Dòng 24–26 chỉ dành cho cấu hình hosting Worker hiện tại, lấy từ máy chủ đang triển khai. **Không thay `SHOP_OPERATIONS_KEY` của dữ liệu đã lưu.** Không commit `.env`, `.env.local` hay đưa các khóa vào JavaScript trình duyệt.

Ảnh `compact2.png` được tạo theo [VietQR Quick Link](https://www.vietqr.io/qr-dong). Trình duyệt gửi thông tin nhận tiền, tổng tiền và mã đơn cho dịch vụ ảnh. Khóa SePay và email khách không nằm trong URL. Trước khi triển khai thương mại, kiểm tra yêu cầu về mẫu ảnh riêng và giới hạn sử dụng của VietQR.

## 6. Chạy bản mới và kiểm tra trước khi chuyển khoản

Trong cửa sổ PowerShell thứ hai đã có `$port` và `$origin`, tại thư mục `SHOP`, dùng Node.js 24 trở lên.

```powershell
node scripts/preview.mjs --port $port --public-origin $origin --webhook-only
```

- `--public-origin` chỉ nhận phần `https://tên-miền`, không có dấu `/` cuối hoặc đường dẫn. `--webhook-only` giới hạn yêu cầu đến tên miền ngrok ở đúng `POST /api/webhooks/sepay`. Mở trang chủ qua ngrok sẽ thấy 404 theo thiết kế. Có thể bỏ cờ này nếu chủ ý muốn chia sẻ cả bản xem thử, nhưng nên giữ khi dùng thông tin ngân hàng.
- Dùng [shop local](http://localhost:8003/shop.html), [đăng nhập](http://localhost:8003/account.html) và [Admin](http://localhost:8003/admin.html#cai-dat) trên cùng host, cổng và tiến trình. Nếu dùng Google Admin, origin `http://localhost:8003` cần có trong danh sách JavaScript origins của OAuth client hiện tại. Đăng nhập đúng tài khoản Google quản trị. Mục **Cài đặt → Thanh toán** cho biết đã nạp cấu hình hay chưa.
- Biến thanh toán được đọc khi khởi động. Sau khi sửa, chạy lại **trước khi tạo đơn**. Nếu bật mà thiếu cấu hình, máy chủ từ chối tạo đơn chuyển khoản có thu tiền. Khi thấy nhãn **Thử nghiệm**, không chuyển tiền.

Thử đường dẫn công khai trong cửa sổ PowerShell khác. Thay URL ví dụ bằng kết quả `$webhook` ở bước 3.

```powershell
curl.exe -i -X POST "https://ten-shop.ngrok-free.dev/api/webhooks/sepay" -H "Content-Type: application/json" --data "{}"
```

1. Yêu cầu trên thiếu chữ ký nên kết quả mong đợi là HTTP `401` với `{"error":"signature"}`. Trang HTML, trang đăng nhập hoặc trang cảnh báo ngrok đều không phải kết quả đúng.
2. Trong trang chi tiết webhook SePay chọn **Gửi thử**. Xem **Nhật ký webhook** để kiểm tra HTTP `200` và `{"success":true}`. Đây là xác nhận máy chủ đã nhận sự kiện. Mẫu không khớp đơn sẽ không đổi trạng thái. Đừng dùng mã đơn thật làm nội dung giả.
3. Thử kiểm tra tự động không cần tiền hoặc tài khoản SePay bằng lệnh dưới. Các ca chạy với kho và khóa tách biệt.

```powershell
node --test --test-name-pattern="SePay|bank configuration|Preview merges" tests/account.test.mjs
```

## 7. Kiểm tra bằng một giao dịch thật 2.000–5.000 ₫

Chỉ thực hiện khi bạn kiểm soát cả hai tài khoản và chấp nhận khoản chuyển, phí hoặc hạn mức của ngân hàng. Dùng đúng chế độ nhận giao dịch thật của SePay. Giữ máy thức và giữ cả hai tiến trình chạy suốt bài thử.

1. Trong trình duyệt của khách, chọn **một gói còn hàng** có tổng 2.000–5.000 ₫. Nếu chưa có, tạo một mã giảm cố định chỉ dùng một lần trên phiên thử riêng. Với giỏ 349.000 ₫ và tài khoản không có chiết khấu, vào **Admin → Cài đặt → Mã giảm giá → Thêm voucher**, chọn **Số tiền cố định**, giá trị `346000`, đơn tối thiểu `349000`, giới hạn `1`, hạn dùng trong tương lai và bật mã. Dùng mã khó đoán. Không đổi giá sản phẩm gốc. Nếu dùng hai tài khoản, mở cửa sổ riêng tư cho khách.
2. Vào giỏ hàng, chọn thanh toán và áp mã nếu có. Kiểm tra số cuối cùng là **3.000 ₫** trong ví dụ. Chọn **Chuyển khoản ngân hàng → Thanh toán bằng VietQR**. Không chọn Ví xu. Ghi lại mã `DH` và chờ nhãn **Chờ thanh toán**.
3. Từ app của một tài khoản khác, quét QR. So sánh ngân hàng, số tài khoản, tên thụ hưởng do app trả về, số tiền và nội dung. Nếu bất kỳ trường nào sai, dừng và sửa cấu hình. Nếu đúng, giữ nguyên mã `DH` và chuyển **một lần**. Nút sao chép số tiền lấy số nguyên, ví dụ `3000`.
4. Kiểm tra tiền đến trong tài khoản nhận, giao dịch trong SePay và phản hồi webhook. Khi webhook hợp lệ đã được ghi, trang đang mở sẽ tự đổi thành **Thanh toán thành công** và ẩn QR ở lần kiểm tra tiếp theo. Chu kỳ 4 giây tính từ phía trình duyệt, thời gian ngân hàng chuyển dữ liệu có thể lâu hơn.
5. Tải lại trang, mở **Tài khoản → Đơn hàng của tôi**, rồi **Admin → Đơn hàng → Làm mới**. Tìm đúng mã, kiểm tra trạng thái **Đã thanh toán** và nhật ký quản trị. Nếu cần thử chống trùng, dùng **Gửi lại** trên chính giao dịch trong nhật ký SePay. Số lần xác nhận và doanh thu không tăng. Không chuyển tiền lần hai.
6. Lưu biên lai và kết quả đối soát bên ngoài bản local trước khi tắt tiến trình. Tắt webhook thử và ngrok sau khi kết thúc. Nếu đơn chưa trả cần giải phóng hàng, đối chiếu ngân hàng trước khi hủy trong Admin.

## 8. Gắn URL khi triển khai thật với Vercel

Shop dùng Worker có `fetch(request, env)`, xác thực nền tảng và các binding `DB`, `BUCKET`. Chỉ đưa thư mục tĩnh lên Vercel hoặc chạy `preview.mjs` dưới dạng function sẽ không có kho đơn dùng chung. Phiên bản này giữ nguyên backend. Có hai cách đặt URL.

**Dùng tên miền Worker trực tiếp.** Triển khai bản build lên môi trường Worker hiện tại, gắn lại đúng kho và khóa vận hành của shop. Cấu hình các biến ở bước 5 tại máy chủ chạy Worker. Cho phép SePay truy cập chính xác `POST /api/webhooks/sepay` qua HTTPS, giữ kiểm tra HMAC. Giữ lớp xác thực hiện tại cho khách và Admin. Nếu dịch vụ hosting bắt đăng nhập trước mọi route, cần công khai riêng endpoint qua hạ tầng hỗ trợ cùng binding. Địa chỉ ví dụ là `https://backend.example.com/api/webhooks/sepay`.

**Dùng tên miền Vercel để chuyển tiếp đến Worker.**

1. Kiểm tra Worker trực tiếp bằng yêu cầu không có chữ ký ở bước 6. Xác minh phản hồi 401 JSON đúng. Nếu còn chuyển hướng đăng nhập, cần giải quyết ở hosting trước.
2. Tại dự án Vercel đang phục vụ tên miền mong muốn, thêm quy tắc sau vào `vercel.json` ở thư mục gốc, thay `backend.example.com` bằng host Worker thật. Nếu đã có quy tắc, ghép vào mảng `rewrites` trước quy tắc bắt tất cả. Tránh trỏ ngược lại chính domain Vercel.

```json
{
  "rewrites": [
    {
      "source": "/api/webhooks/sepay",
      "destination": "https://backend.example.com/api/webhooks/sepay"
    }
  ]
}
```

3. Deploy Production. Đặt webhook mới trong SePay trỏ tới `https://ten-du-an.vercel.app/api/webhooks/sepay` hoặc domain chính thức của shop. Chọn khóa HMAC riêng cho production. Dùng [external rewrite của Vercel](https://vercel.com/docs/routing/rewrites) để chuyển tiếp nguyên thân yêu cầu và hai header `X-SePay-Timestamp`, `X-SePay-Signature`. Không dùng redirect, cache, phân tích rồi ghi lại JSON hay ghép khóa vào query string.
4. Nếu Vercel chỉ chuyển tiếp, biến thanh toán vẫn đặt ở Worker. Quy tắc trên chỉ phục vụ webhook. Nếu giao diện cũng đặt trên Vercel, cần cấu hình riêng lớp xác thực tin cậy và API tài khoản của shop để cùng đọc, ghi **đúng kho đơn của Worker**. Không tự nhận danh tính từ header do khách gửi lên.
5. Kiểm tra domain production tránh bị Deployment Protection hoặc trang xác thực chặn webhook. Chỉ cho phép truy cập cần thiết. Lặp lại hai phép thử ở bước 6 trên domain Vercel rồi đối chiếu một đơn nhỏ ở bước 7 trước khi mở bán. Tắt webhook ngrok cũ sau khi đã đối soát xong.

## 9. Chẩn đoán và giới hạn

| Hiện tượng | Cách xử lý |
| --- | --- |
| 401 khi SePay gửi | Kiểm tra HMAC-SHA256, khóa đúng môi trường, giờ máy chủ lệch tối đa 5 phút, header và body gốc qua proxy. |
| 404, 405, 421, 502 hoặc trả HTML | Kiểm tra đường dẫn không có dấu `/` cuối, phương thức POST, cổng, domain ngrok, tiến trình Node, lớp bảo vệ và rewrite. |
| 409, 429 hoặc 5xx | Kiểm tra cấu hình, dung lượng, khóa kho hoặc xung đột ghi. Khi đã xử lý, xem SePay tự gửi lại hoặc gửi lại từ nhật ký. |
| Webhook trả 200 nhưng vẫn chờ | Đối chiếu `id` giao dịch, `transferType=in`, `gateway`, `accountNumber`, `content`, `code` nếu có, `transferAmount` và đúng tiến trình đang giữ đơn. 200 không bảo đảm giao dịch thuộc một đơn. |
| Mã QR lỗi | Kiểm tra kết nối tới `img.vietqr.io`, mã ngân hàng và số tài khoản. Nếu chuyển thủ công, vẫn kiểm tra người nhận trong app. |
| Tiền đã trừ nhưng chưa thấy thành công | Không thanh toán thêm. Đối chiếu sao kê và nhật ký SePay trước khi thử gửi lại. Giữ mã đơn và mã giao dịch để xử lý nếu phiên local đã mất. |

- Chỉ xử lý một khoản vào bằng hoặc lớn hơn tổng đơn sau giảm giá, khớp một mã duy nhất. Không cộng dồn các lần chuyển thiếu, tự hoàn tiền thừa, cộng xu hay mở lại đơn đã hủy. Chuyển dư, chuyển thiếu, chuyển nhiều lần hoặc tiền đến sau hủy cần đối soát thủ công.
- Khi thay đổi ngân hàng, QR cũ sẽ bị ẩn nếu cấu hình khác thời điểm tạo đơn. Đối chiếu hết đơn chờ trước khi đổi tài khoản hoặc tắt webhook.
- Với kho hiện tại, mã giao dịch SePay và trạng thái thanh toán được ghi có điều kiện vào cùng tài liệu mã hóa. Trùng xử lý được ngăn trong phạm vi kho đó. Mỗi lần đọc phải nạp tài liệu chung, có giới hạn kích thước và xung đột khi nhiều người cùng ghi. Trước khi tăng quy mô, cần theo dõi lỗi ghi, sao lưu và đối soát định kỳ. Về lâu dài nên có lưu trữ giao dịch bền vững với ràng buộc duy nhất trên mã giao dịch và tác vụ đối soát tự động.
