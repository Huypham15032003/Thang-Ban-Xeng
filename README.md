# Thằng Bán Xẻng

Bản đầy đủ của cửa hàng nằm trong `web/` và `worker/`. Website đầy đủ được phục vụ từ mã nguồn trong `web/` thông qua `worker/`. Các trang HTML ở thư mục gốc là bản xem trước tĩnh, không có máy chủ đăng nhập, thanh toán và quản trị.

## Chạy thử

Dùng Node.js 24 và npm tại thư mục gốc. Dự án không cần cài thêm gói.

```sh
npm test
npm run build
npm run validate
npm run dev
```

Mở [localhost:8001](http://localhost:8001/). Bản chạy thử dùng dữ liệu trong bộ nhớ và khởi tạo lại khi khởi động máy chủ. Các bài kiểm thử dùng tài khoản và dữ liệu nhà cung cấp giả lập.

Để thử đăng nhập quản trị và kết nối RoboticVN, sao chép `.env.example` thành `.env.local` rồi điền cấu hình riêng. Mở `/account.html?admin` trên origin đã đăng ký cho Google Client ID. Có thể chọn cổng khác bằng `npm run dev -- --port 8002`. Xem [prompt bàn giao](AI-HANDOFF.md) trước khi làm tiếp trên nhánh riêng.

## Sản phẩm và kho

- Trong **Sản phẩm**, thêm sản phẩm cùng gói đầu tiên, sau đó chọn **Thêm gói**. Mỗi gói có tên, giá, trạng thái hiển thị và liên kết RoboticVN riêng. **Sửa sản phẩm** đổi tên và mô tả chung.
- Trong **Nhà cung cấp**, chọn mặt hàng RoboticVN và biến thể, rồi bấm **Chọn sản phẩm để gắn**. Có thể tạo sản phẩm tài khoản mới, thêm gói vào một sản phẩm hoặc chọn gói đã có. Cửa hàng chỉ lưu liên kết khi bạn bấm **Gắn nguồn**.
- Chọn **Nhập tay** ở dòng gói để thêm tài khoản được phép phân phối. Mỗi dòng có dạng `tên đăng nhập|mật khẩu`.
- Khi bật **Dùng số lượng RoboticVN làm tồn bán**, số lượng bán theo biến thể đã gắn. Kho nhập tay được dùng để giao đơn. Nếu không xác nhận được tồn RoboticVN, gói tạm ngừng nhận đơn. Khi tắt tùy chọn này, tổng tồn bằng kho nhập tay cộng tồn đã xác nhận từ RoboticVN.
- Trong **Kho tài khoản**, có thể xóa mềm dòng Live hoặc Die và khôi phục từ **Đã xóa**. Các dòng đang giữ hoặc đã giao được bảo vệ. Mỗi thao tác lưu người thực hiện và lý do.
- Đơn thử nghiệm ưu tiên giữ tài khoản nhập tay. Cửa hàng chỉ đọc số lượng của RoboticVN. Người quản trị cần bổ sung đủ tài khoản thực có vào kho trước khi giao cho khách.

## Cấu hình máy chủ

Cần Worker, xác thực người dùng ở lớp hosting, D1 cho dữ liệu cũ và đăng nhập, cùng R2 cho dữ liệu vận hành tạm. Cấu hình máy chủ nhận `DB` và `BUCKET`. Tập tin `.openai/hosting.json` trong repo chỉ khai báo tên binding. Gắn mã dự án riêng khi triển khai. Không công khai máy chủ thử nghiệm hay tin cậy các header danh tính do khách tự gửi.

Đặt các giá trị `GOOGLE_CLIENT_ID`, `SHOP_ADMIN_SITE_USER`, `SHOP_ADMIN_EMAIL`, `SHOP_ADMIN_GOOGLE_EMAIL`, `ROBOTICVN_API_KEY` và `SHOP_OPERATIONS_KEY` trong môi trường máy chủ. Khóa vận hành là 32 byte ngẫu nhiên mã hóa thành 64 ký tự hex. Phải giữ nguyên khóa cho dữ liệu đã lưu.

Các thay đổi gói, kho, đơn, ví và nhật ký được ghi có điều kiện vào cùng một tệp mã hóa. Hãy chuyển sang giao dịch cơ sở dữ liệu phù hợp với quy mô thực tế trước khi nhận thanh toán thật. GitHub Pages chỉ chạy giao diện tĩnh.
