# Câu hỏi hội đồng có thể hỏi, giải thích hai ứng dụng và giới hạn

## Hai ứng dụng
- **Web LMS** (https://skynex.best): Student học, làm Blockly và Python, chạy mô phỏng MuJoCo, xem Digital Twin, nộp bài. Instructor chấm, công bố điểm, duyệt chương trình. School Admin và System Admin quản trị trường, lớp, robot. Student chỉ dùng Web.
- **Lab Station (Desktop)**: dành cho Operator (nhân sự có `robot.control`, ở đây là tài khoản Instructor). Nhận chương trình đã duyệt, kiểm an toàn, chạy trên SO-101, STOP, hiện telemetry. Student bị từ chối ngay ở đăng nhập (`role_not_operator`).
- **Chung một server và database**: cả hai gọi cùng Education API và PostgreSQL. Instructor duyệt trên Web, bản ghi duyệt nằm trong database, Desktop đọc đúng bản ghi đó. Không có kênh trực tiếp Web ↔ Desktop.
- **Edge**: Simulation Edge chạy MuJoCo cho Student; Physical Edge riêng gắn một robot thật qua Binding. Hai thứ tách biệt.

## Câu hỏi và trả lời ngắn
| Câu hỏi | Trả lời trung thực |
|---|---|
| VLA có điều khiển robot thật không? | Chưa. Có inference thật SmolVLA (Hugging Face) từ prompt, ra 50 bước × 6 khớp, kiểm giới hạn trong mô phỏng. Không có đường chạy xuống robot. Đó là hướng phát triển |
| Robot thật đã chạy chưa? | Bằng chứng gần nhất cho bản cuối là mô phỏng và Operator Queue. Nghiệm thu robot thật làm 16/12; kết quả sẽ báo sau |
| Chấm điểm và chạy robot khác gì? | Chấm điểm là đánh giá học tập; duyệt là cho phép một lần chạy cụ thể, gắn plan và SHA-256; chạy là Operator xác nhận trên Desktop |
| Student làm gì ngoài Web? | Không. Student không đăng nhập được Desktop |
| Làm sao biết bài đã duyệt không bị đổi? | Bài nộp bất biến, kế hoạch có SHA-256; Edge từ chối plan sai hash |
| Điều gì xảy ra khi mạng hoặc API lỗi? | Desktop dừng quyền Operator ngay (fail closed); STOP luôn dùng được không cần đăng nhập |
| Import/export có gì? | Gói JSON `vista-course-package` xuất/nhập khóa, module, bài, quiz; mẫu Excel để nhập; bản trùng bị chặn 409. Chưa có nút xuất Excel |
| Test thế nào? | CI trên PR #374: API 2.398, Web 1.719, nhóm DB 541, Runtime 428+8 và 61, Edge 119, AI 18, Desktop 173 test fixture; Playwright smoke riêng |
| Vì sao không load test? | Chưa có dữ liệu tải khai báo; ghi là giới hạn (TC-NFR03-01 NOT_RUN) |
| Vì sao có nhiều dữ liệu thử `ACCEPT-20261215`? | Nhãn nghiệm thu, không hiện với học sinh; archive sau bảo vệ |
| Python editor hỗ trợ gì? | Tô màu cú pháp và gợi ý `robot.*`; lệnh ngoài danh sách bị từ chối khi chạy |

## Giới hạn thực tế (nói thẳng)
VLA chưa điều khiển robot thật; chưa dual-arm; chưa load test; một API instance; Student Level 1 chưa kiểm trên Production; vài case ở workbook chưa chạy được vì phần cứng; chưa có transcript gốc để đối chiếu từng câu.
