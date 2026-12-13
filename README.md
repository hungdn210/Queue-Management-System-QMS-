# Lấy số thứ tự tại quầy

Khách quét mã QR, nhập tên và số điện thoại để lấy số thứ tự và theo dõi lượt trên điện thoại. Nhân viên gọi số từ trang quản trị, còn TV hiển thị số đang phục vụ. Hệ thống có thể gửi SMS khi khách sắp đến lượt. Số thứ tự bắt đầu lại từ 1 mỗi ngày theo giờ Việt Nam.

## Chạy trên máy

Dùng Node.js 22.13 trở lên để chạy các lệnh bên dưới. Trên Windows, có thể dùng `Copy-Item .env.example .env` thay cho `cp`.

```sh
npm install
cp .env.example .env
npm start
```

Đặt `ADMIN_PASSWORD` trong `.env` rồi mở `http://localhost:3000`. Vào `/admin` để quản lý hàng chờ và mở `/display` trên TV. Dùng `npm run dev` để tự khởi động lại khi sửa mã nguồn.

## Các trang

- `/` — Khách lấy số.
- `/t/…` — Vé và lượt hiện tại của khách.
- `/admin` — Nhân viên quản lý hàng chờ.
- `/display` — Màn hình TV tại quầy.
- `/poster` — In poster mã QR.
- `/login` — Nhân viên đăng nhập.

## Quy trình hằng ngày

1. In poster mã QR từ `/poster` và dán tại quầy.
2. Khách quét mã, nhập họ tên và số điện thoại, rồi theo dõi lượt trên vé.
3. Nhân viên bấm “Gọi số tiếp theo” khi quầy sẵn sàng. TV hiển thị số vừa gọi.
4. Sau khi nhân viên gọi số, hệ thống tự gửi SMS cho khách còn tối đa `NOTIFY_AHEAD` người chờ phía trước.

## Cấu hình

| Biến | Ý nghĩa |
| --- | --- |
| `PORT` | Cổng của máy chủ. Mặc định `3000`. |
| `SHOP_NAME` | Tên cửa hàng hoặc quầy. Mặc định `Quầy dịch vụ`. |
| `BASE_URL` | Địa chỉ công khai dùng trong QR và SMS, ví dụ `https://layso.example.com`. Nếu để trống, máy chủ lấy địa chỉ từ yêu cầu hiện tại. |
| `ADMIN_PASSWORD` | Mật khẩu quản trị. Nếu để trống, máy chủ cảnh báo và dùng `admin`. |
| `NOTIFY_AHEAD` | Gửi SMS khi số người chờ phía trước nhỏ hơn hoặc bằng giá trị này. Mặc định `2`. |
| `AVG_MINUTES` | Số phút phục vụ ước tính cho mỗi khách khi hôm nay có dưới 3 vé đã phục vụ. Mặc định `5`. |
| `SMS_PROVIDER` | `console` để in nội dung SMS vào nhật ký hoặc `esms` để gửi qua eSMS. Mặc định `console`. |
| `ESMS_API_KEY`, `ESMS_SECRET_KEY` | Khóa API do eSMS cấp. |
| `ESMS_BRANDNAME` | Tên thương hiệu gửi tin đã đăng ký với eSMS. |

## In mã QR

1. Đặt `BASE_URL` thành địa chỉ mà điện thoại của khách truy cập được.
2. Đăng nhập tại `/login`, mở `/poster` rồi in bằng chức năng in của trình duyệt. Cũng có thể tải ảnh tại `/qr.svg` để đưa vào mẫu in riêng. Chừa lề trắng quanh ảnh QR.
3. Quét thử bản in bằng điện thoại để kiểm tra đường dẫn trước khi dán tại quầy.

## Thiết lập eSMS

1. Đăng ký tài khoản eSMS và lấy API Key, Secret Key trong phần quản lý API.
2. Đăng ký Brandname và mẫu tin nhắn chăm sóc khách hàng với eSMS. Gửi mẫu có số thứ tự, số người đang chờ và liên kết vé để eSMS xác nhận. [Tài liệu API SMS chăm sóc khách hàng](https://developers.esms.vn/esms-api/ham-gui-tin/tin-nhan-sms-otp-cskh)
3. Điền ba biến `ESMS_*` trong `.env`, đặt `SMS_PROVIDER=esms` và khởi động lại máy chủ.
4. Tạo hai vé bằng số điện thoại thử, sau đó gọi vé đầu tiên trong trang quản trị để kiểm tra SMS cho vé thứ hai.

Máy chủ kiểm tra vé đủ điều kiện gửi SMS sau khi hàng chờ thay đổi. Nếu gửi lỗi, máy chủ ghi nhật ký và thử lại vào lần thay đổi tiếp theo nếu vé vẫn đủ điều kiện.

## Triển khai trên Render với Turso

1. Đăng ký tại [turso.tech](https://turso.tech), chọn **Create database** và dùng gói Free với libSQL. Sao chép **Database URL** (`libsql://…`) và tạo **token** có quyền ghi.
2. Commit và push mã nguồn, gồm `render.yaml`, lên repo GitHub hiện có. Giữ mật khẩu và token trong phần cấu hình trên Render.
3. Vào [render.com](https://render.com), đăng nhập bằng GitHub, chọn **New → Blueprint** rồi chọn repo. Nhập `ADMIN_PASSWORD`, `TURSO_DATABASE_URL` và `TURSO_AUTH_TOKEN`, rồi chọn **Deploy Blueprint**.
4. Mở địa chỉ `https://….onrender.com` của dịch vụ, đăng nhập tại `/login`, mở `/poster` và in poster mã QR. Máy chủ tự dùng địa chỉ này cho mã QR và đường dẫn trong SMS; chỉ cần đặt `BASE_URL` khi dùng tên miền riêng.

- Dịch vụ Render Free ngủ sau khoảng 15 phút không có truy cập. Mở `/display` trên TV trong giờ làm việc để giữ dịch vụ hoạt động. Lượt truy cập đầu tiên sau khi ngủ mất khoảng 1 phút. [Tài liệu Render Free](https://render.com/docs/free)
- Gói miễn phí phù hợp để dùng thử. Khi dùng hằng ngày tại quầy, nâng cấp lên một máy chủ Render trả phí.
- Muốn gửi SMS thật, cần nhà cung cấp SMS. Với eSMS, đặt `SMS_PROVIDER=esms` và điền các biến `ESMS_*` theo hướng dẫn ở trên.
