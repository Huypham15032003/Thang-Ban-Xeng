# Thằng Bán Xẻng

Bản đầy đủ của cửa hàng nằm trong `web/` và `worker/`. Website đầy đủ được phục vụ từ mã nguồn trong `web/` thông qua `worker/`. Các trang HTML ở thư mục gốc là bản xem trước tĩnh, không có máy chủ đăng nhập, thanh toán và quản trị.

## Thanh toán VietQR

Xem [hướng dẫn cấu hình SePay, ngrok, Vercel và thử đơn 3.000 ₫](VIETQR.md). Mặc định VietQR tắt. Bản local giữ đơn trong bộ nhớ, nên hãy cấu hình và chạy lại trước khi tạo đơn. Chỉ mở webhook qua ngrok bằng cờ `--webhook-only` nếu muốn giữ giao diện ở localhost.

## Chạy thử

Dùng Node.js 24 và npm tại thư mục gốc. Dự án không cần cài thêm gói.

```sh
npm test
npm run build
npm run validate
npm run dev
```

Mở [localhost:8001](http://localhost:8001/). Bản chạy thử dùng dữ liệu trong bộ nhớ. Nếu có bản xuất danh mục hợp lệ trong `.local-shop/catalog/`, máy chủ thử nghiệm đọc bản gần nhất khi khởi động với cửa hàng trống. Các thay đổi quản trị, tài khoản, đơn và giỏ của phiên thử vẫn mất khi dừng máy chủ. Các bài kiểm thử dùng tài khoản và dữ liệu nhà cung cấp giả lập.

### Lưu danh mục để dùng sau

- Chạy `npm run catalog:export -- 30` với khóa ROBOTICVN trong `.env.local`. Số cuối là phần trăm cộng vào giá nguồn cho bản xem thử. Mỗi lần xuất thành công tạo một tệp JSON riêng có mốc thời gian, ngoài thư mục công khai. Tệp này phản ánh danh mục nhà cung cấp tại thời điểm đọc. Các tùy chỉnh thủ công của quản trị viên thuộc phiên cửa hàng riêng.
- Khi chuyển dữ liệu sau này, dùng `sourceId` và `plans[].sourceVariant` để đối chiếu. Mã nội bộ trong bản xuất mới có thể khác bản cũ. Mỗi sản phẩm có một đường dẫn `image` tương đối từ `web/`. Tồn kho đã lưu chỉ để đối chiếu. Máy chủ xác minh lại qua cơ chế kho hiện có. Mục TEST API được lưu và ẩn khi nạp bản xem thử.
- Máy chủ thật không đọc thư mục này. Chỉ khi cần cập nhật hai tệp HTML tĩnh tại thư mục gốc, chạy `node scripts/static-storefront.mjs`. Lệnh này tạo lại `index.html` và `shop.html` từ các trang trong `web/` cùng danh sách tên và giá bán tham khảo. Bản tĩnh không kết nối API hay xử lý giao dịch.

Sao chép `.env.example` thành `.env.local` rồi điền cấu hình riêng. Khách hàng và quản trị viên cùng đăng nhập tại `/account.html`. Đặt `GOOGLE_CLIENT_ID` và một địa chỉ `SHOP_ADMIN_GOOGLE_EMAIL`, sau đó dùng nút Google trên origin đã đăng ký. Chỉ phiên Google đã xác minh đúng email này của chủ trang mới mở được trang quản trị. Đăng ký bằng mật khẩu với cùng email chỉ tạo tài khoản khách. Mục Thành viên cho phép chọn User hoặc CTV.

Chạy `npm run dev -- --port 8003` để dùng [localhost:8003](http://localhost:8003/account.html). Xem [prompt bàn giao](AI-HANDOFF.md) trước khi làm tiếp trên nhánh riêng.

### Kết nối RoboticVN khi chạy thử

Trên Windows, chạy `npm.cmd run roboticvn` tại thư mục gốc của dự án. Dán riêng giá trị khóa vào ô **Khóa API RoboticVN**, rồi bấm **Kiểm tra và lưu**. Cửa sổ che ký tự và chỉ lưu khóa khi đọc được danh mục từ RoboticVN. Nếu kiểm tra thất bại, khóa cũ được giữ nguyên.

Khóa được lưu dạng văn bản trong `.env.local` ở thư mục gốc của bản đang chạy. Bạn cũng có thể sửa trực tiếp dòng `ROBOTICVN_API_KEY=` và bỏ dấu `#` ở đầu dòng nếu có. Giữ tệp này ngoài Git và không chia sẻ nội dung.

Vào **Nhà cung cấp → Làm mới dữ liệu** để kiểm tra. Máy chủ đọc lại khóa khi kết nối, không cần khởi động lại hay xóa dữ liệu thử. Nếu đã đặt khóa trong môi trường khởi chạy, giá trị đó được ưu tiên trong suốt phiên.

## Ví xu và duyệt nạp thử

- Khách đăng nhập, mở [Ví xu của tôi](http://127.0.0.1:8001/account.html#vi-xu), chọn số tiền rồi gửi yêu cầu. Tỷ lệ thử nghiệm là 1 ₫ = 1 xu. Mỗi tài khoản được giữ một yêu cầu chờ duyệt và có thể hủy trước khi được xử lý. Không chuyển tiền thật.
- Trong [Quản trị → Ví & xu](http://127.0.0.1:8001/admin.html#vi-xu), đối chiếu mã nạp, tài khoản và số tiền. Kiểm tra số dư trước và sau rồi xác nhận. Nếu từ chối, nhập lý do để khách biết. Ví gắn với mã tài khoản đăng nhập. Hai tài khoản Google và mật khẩu có cùng địa chỉ email vẫn có ví riêng.
- **Giao dịch ví** cho phép tra cứu theo tên, email, mã nạp hoặc mã đơn. **Số dư tài khoản** cho phép xem lịch sử và điều chỉnh có lý do. Ghi nhận nạp trực tiếp chỉ áp dụng khi tài khoản không có yêu cầu chờ duyệt. Cộng, trừ thủ công và hoàn xu không tính vào tổng tiền nạp. Lý do điều chỉnh và hoàn xu hiển thị cho khách, nên tránh nhập ghi chú nội bộ.
- Chọn **Ví xu** khi tạo đơn để trừ xu theo tổng sau ưu đãi. Trong **Đơn hàng**, hoàn tiền trả xu về tài khoản đã mua. Các thao tác duyệt và điều chỉnh đều có nhật ký. Khi dữ liệu thay đổi trong lúc xác nhận, làm mới để đối chiếu trước khi thao tác lại.
- [Tổng quan](http://127.0.0.1:8001/admin.html#tong-quan) hiển thị các yêu cầu chờ duyệt, đơn cần giao và tồn kho đã xác minh. Bấm **Làm mới** để kiểm tra thêm các nguồn đã hết thời hạn lưu tạm. Kho chưa xác minh được tách riêng khỏi các gói sắp hết hàng.

Ví dùng chung tệp vận hành mã hóa hiện có. Máy chủ chạy thử giữ dữ liệu phiên trong bộ nhớ. Tải lại trang hoặc đăng nhập lại trong cùng phiên máy chủ vẫn giữ số dư. Dừng máy chủ thử sẽ mất dữ liệu ví của phiên đó. Ví thử nghiệm không nhận tiền qua webhook SePay của đơn hàng.

## Sản phẩm và kho

- Trong **Sản phẩm**, thêm sản phẩm cùng gói đầu tiên, sau đó chọn **Thêm gói**. Mỗi gói có tên, giá, trạng thái hiển thị và liên kết RoboticVN riêng. **Sửa sản phẩm** đổi tên và mô tả chung.
- Trong **Nhà cung cấp**, chọn mặt hàng RoboticVN và biến thể, rồi bấm **Chọn sản phẩm để gắn**. Có thể tạo sản phẩm tài khoản mới, thêm gói vào một sản phẩm hoặc chọn gói đã có. Cửa hàng chỉ lưu liên kết khi bạn bấm **Gắn nguồn**.
- Chọn **Nhập tay** ở dòng gói để thêm tài khoản được phép phân phối. Mỗi dòng có dạng `tên đăng nhập|mật khẩu`.
- Khi bật **Dùng số lượng RoboticVN làm tồn bán**, số lượng bán theo biến thể đã gắn. Kho nhập tay được dùng để giao đơn. Nếu không xác nhận được tồn RoboticVN, gói tạm ngừng nhận đơn. Khi tắt tùy chọn này, tổng tồn bằng kho nhập tay cộng tồn đã xác nhận từ RoboticVN.
- Trong **Kho tài khoản**, có thể xóa mềm dòng Live hoặc Die và khôi phục từ **Đã xóa**. Các dòng đang giữ hoặc đã giao được bảo vệ. Mỗi thao tác lưu người thực hiện và lý do.
- Đơn hàng ưu tiên giữ tài khoản nhập tay. Cửa hàng chỉ đọc số lượng của RoboticVN. Người quản trị cần bổ sung đủ tài khoản thực có vào kho trước khi giao cho khách.

## Cấu hình máy chủ

Cần Worker, xác thực người dùng ở lớp hosting, D1 cho dữ liệu cũ và đăng nhập, cùng R2 cho dữ liệu vận hành tạm. Cấu hình máy chủ nhận `DB` và `BUCKET`. Tập tin `.openai/hosting.json` trong repo chỉ khai báo tên binding. Gắn mã dự án riêng khi triển khai. Không công khai máy chủ thử nghiệm hay tin cậy các header danh tính do khách tự gửi.

Đặt các giá trị `GOOGLE_CLIENT_ID`, `SHOP_ADMIN_SITE_USER`, `SHOP_ADMIN_EMAIL`, `SHOP_ADMIN_GOOGLE_EMAIL`, `ROBOTICVN_API_KEY` và `SHOP_OPERATIONS_KEY` trong môi trường máy chủ. Khóa vận hành là 32 byte ngẫu nhiên mã hóa thành 64 ký tự hex. Phải giữ nguyên khóa cho dữ liệu đã lưu.

Các thay đổi gói, kho, đơn, ví và nhật ký được ghi có điều kiện vào cùng một tệp mã hóa. Hãy chuyển sang giao dịch cơ sở dữ liệu phù hợp với quy mô thực tế trước khi nhận thanh toán thật. GitHub Pages chỉ chạy giao diện tĩnh.
