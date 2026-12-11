# Bộ kịch bản & dữ liệu thực nghiệm đánh giá hệ thống (Mục 4.6 – 4.7)

Thư mục này lưu toàn bộ bộ dữ liệu đối chuẩn, kịch bản đo hiệu năng và kết quả thực nghiệm của đồ án hệ thống luyện thi IELTS Pro.

## 1. Cấu trúc thư mục

- `api-perf-k6.js` — Kịch bản kiểm thử tải k6 (10 → 25 → 50 người dùng đồng thời) cho các API chính.
- `run-api-perf.js` — Script đo thời gian phản hồi API (TB, p50, p95, p99, thông lượng) với 10 & 25 VU.
- `run-grading-eval.js` — Script đánh giá chất lượng và độ ổn định chấm điểm AI (30 bài Writing × 3 lần + 20 bài Speaking × 3 lần = 150 lượt chấm thật).
- `run-whisper-perf.js` — Script đo độ trễ phiên âm giọng nói bằng Groq Whisper (`whisper-large-v3`) và sinh giọng đọc TTS Deepgram Aura.
- `run-chatbot-live.js` — Script kiểm thử hộp thoại trợ lý AI với mô hình thật (đúng vai trò, bám ngữ cảnh học tập, từ chối prompt injection).
- `plot-grading-eval.py` — Script Python (Matplotlib) vẽ các biểu đồ phân tán, phân bố sai số và độ ổn định 3 lần chấm.
- `datasets/writing-benchmark.json` — Bộ 30 bài IELTS Writing (10 Task 1 + 20 Task 2, dải band 4.5–8.0) kèm đề bài, ghi chú tiêu chí và band tham chiếu.
- `datasets/speaking-benchmark.json` — Bộ 20 bài IELTS Speaking (7 Part 1 + 7 Part 2 + 6 Part 3, dải band 4.5–8.0) dạng bản phiên âm văn bản (transcript) kèm câu hỏi, cue card và band tham chiếu.
- `results/` — Kết quả thô (`.json`), báo cáo tổng hợp (`.md`), bản đối chứng trước hiệu chuẩn (`v1-before-calibration/`) và biểu đồ (`charts/`).

## 2. Nguồn gốc bộ dữ liệu & phạm vi đánh giá

- **Writing (30 bài) và Speaking (20 bài)** được biên soạn theo cấu trúc đề thi IELTS Academic thực tế (dạng biểu đồ/bảng/quy trình/bản đồ cho Task 1; nghị luận xã hội cho Task 2; phỏng vấn Part 1, Cue Card Part 2, thảo luận học thuật Part 3 cho Speaking) và gán nhãn điểm tham chiếu từ band `4.5` đến `8.0` đối chiếu trực tiếp với bảng tiêu chí chính thức *IELTS Public Band Descriptors* (do tác giả tự gán nhãn và kiểm tra chéo với các bài mẫu chuẩn Cambridge/IELTS công khai).
- **Speaking không đi qua Whisper trong 60 lượt chấm điểm**: Để đánh giá tách bạch sai số của mô hình chấm điểm LLM (không lẫn nhiễu nhận dạng giọng nói), bộ 20 bài Speaking được truyền trực tiếp dưới dạng bản phiên âm (`transcript`). Độ trễ và độ chính xác của tầng phiên âm Whisper được đo riêng tại `run-whisper-perf.js` (`results/whisper-perf-results.json`).

## 3. Cách chạy lại thực nghiệm

```bash
# 1. Tính lại báo cáo tổng hợp từ kết quả đã lưu (không gọi lại API AI)
node backend/eval/run-grading-eval.js --summarize-only

# 2. Chạy lại đánh giá chấm điểm AI với mô hình thật (cần GEMINI_API_KEY / GROQ_API_KEY trong backend/.env)
node backend/eval/run-grading-eval.js --runs=3 --concurrency=3

# 3. Đo hiệu năng API bằng k6 (cần server chạy tại http://127.0.0.1:5000)
k6 run -e BASE_URL=http://127.0.0.1:5000 -e AUTH_TOKEN=<jwt> backend/eval/api-perf-k6.js

# 4. Đo hiệu năng phiên âm Whisper
node backend/eval/run-whisper-perf.js

# 5. Kiểm thử Chatbot AI với mô hình thật
node backend/eval/run-chatbot-live.js
```
