# Báo cáo Đánh giá Chất lượng Chấm điểm AI (Writing & Speaking)

- Ngày thực hiện: 2026-12-09T08:03:02.461Z

## IELTS Writing (30 bài × 3 lần = 90 lượt chấm)

- **Mô hình:** Chính = `gemini (gemini-3.5-flash-lite)` | Dự phòng = `groq (openai/gpt-oss-120b)`
- **MAE (trung bình 3 lần):** 0.644 band | **RMSE:** 0.789 band | **Bias (AI − Tham chiếu):** +0.589 band
- **Tỷ lệ lệch ≤ 0,5 band:** 18/30 (60%) | **≤ 1,0 band:** 25/30 (83.33%)
- **Tương quan Pearson (r):** 0.857 | **Spearman (ρ):** 0.906
- **Độ ổn định 3 lần chấm:** SD trung bình = 0.206 band | Trùng khít 3/3 lần = 9/30 (30%) | Chênh lệch max−min ≤ 0,5 band = 24/30 (80%)
- **Thời gian chấm AI thật:** min = 5.57s | TB = 41.51s | p50 = 31.77s | p95 = 88.61s | max = 93.84s

### Các ca lệch > 0,5 band (12 bài)
| Mã | Phân loại | Chủ đề | Điểm tham chiếu | 3 lần AI | TB AI | Sai số |
|---|---|---|---:|---|---:|---:|
| W11 | Task 1 | City Population Line Graph | 5.5 | 7, 7.5, 7 | 7.17 | +1.67 |
| W07 | Task 1 | Coffee & Tea Consumption | 5.0 | 7, 6.5, 6.5 | 6.67 | +1.67 |
| W06 | Task 1 | Electricity Generation Pie Chart | 5.0 | 6.5, 6, 6.5 | 6.33 | +1.33 |
| W16 | Task 1 | Glass Bottle Recycling Process | 6.0 | 7, 7.5, 7.5 | 7.33 | +1.33 |
| W15 | Task 1 | Recycling Rates Bar Chart | 6.0 | 7, 7, 7.5 | 7.17 | +1.17 |
| W09 | Task 2 | Fast Food Health Impact | 5.5 | 6.5, 6.5, 6.5 | 6.50 | +1.00 |
| W13 | Task 2 | Artificial Intelligence and Jobs | 6.0 | 7, 7, 7 | 7.00 | +1.00 |
| W21 | Task 1 | University Student Enrollment Table | 6.5 | 7, 7.5, 8 | 7.50 | +1.00 |
| W12 | Task 2 | Environmental Responsibility | 6.0 | 7, 6.5, 7 | 6.83 | +0.83 |
| W14 | Task 2 | Aging Population | 6.0 | 7, 7, 6.5 | 6.83 | +0.83 |
| W19 | Task 2 | Advertising Targeted at Children | 6.5 | 7, 7, 8 | 7.33 | +0.83 |
| W20 | Task 2 | Urbanization & Housing | 6.5 | 7, 7.5, 7.5 | 7.33 | +0.83 |

## IELTS Speaking (20 bài × 3 lần = 60 lượt chấm)

- **Mô hình:** Chính = `gemini (gemini-3.5-flash-lite)` | Dự phòng = `groq (openai/gpt-oss-120b)`
- **MAE (trung bình 3 lần):** 0.933 band | **RMSE:** 1.019 band | **Bias (AI − Tham chiếu):** +0.933 band
- **Tỷ lệ lệch ≤ 0,5 band:** 5/20 (25%) | **≤ 1,0 band:** 13/20 (65%)
- **Tương quan Pearson (r):** 0.903 | **Spearman (ρ):** 0.919
- **Độ ổn định 3 lần chấm:** SD trung bình = 0.103 band | Trùng khít 3/3 lần = 12/20 (60%) | Chênh lệch max−min ≤ 0,5 band = 19/20 (95%)
- **Thời gian chấm AI thật:** min = 14.05s | TB = 41.56s | p50 = 30.05s | p95 = 78.36s | max = 89.59s

### Các ca lệch > 0,5 band (15 bài)
| Mã | Phân loại | Chủ đề | Điểm tham chiếu | 3 lần AI | TB AI | Sai số |
|---|---|---|---:|---|---:|---:|
| S06 | Part 1 | Coffee & Tea | 5.5 | 7, 7, 7 | 7.00 | +1.50 |
| S09 | Part 1 | Reading Habits | 6.0 | 7.5, 7.5, 7.5 | 7.50 | +1.50 |
| S11 | Part 3 | Urban Living & Environment | 6.0 | 7.5, 7.5, 7.5 | 7.50 | +1.50 |
| S01 | Part 1 | Hometown & Daily Routine | 4.5 | 6, 6, 5.5 | 5.83 | +1.33 |
| S12 | Part 1 | Work & Study | 6.0 | 7.5, 7, 7.5 | 7.33 | +1.33 |
| S10 | Part 2 | A Person Who Inspired You | 6.0 | 7, 7, 7.5 | 7.17 | +1.17 |
| S17 | Part 3 | Work & Automation | 7.0 | 8.5, 8, 8 | 8.17 | +1.17 |
| S03 | Part 1 | Music | 5.0 | 6, 6, 6 | 6.00 | +1.00 |
| S04 | Part 2 | A Memorable Trip | 5.0 | 6, 6, 6 | 6.00 | +1.00 |
| S07 | Part 2 | A Useful Skill You Learned | 5.5 | 6.5, 6.5, 6.5 | 6.50 | +1.00 |
| S08 | Part 3 | Online Shopping | 5.5 | 6.5, 6.5, 6.5 | 6.50 | +1.00 |
| S14 | Part 3 | Education & Exams | 6.5 | 7.5, 7.5, 7.5 | 7.50 | +1.00 |
| S15 | Part 1 | Weather & Seasons | 6.5 | 7.5, 7, 8 | 7.50 | +1.00 |
| S05 | Part 3 | Sports and Health | 5.0 | 6, 5.5, 5.5 | 5.67 | +0.67 |
| S16 | Part 2 | A Difficult Decision You Made | 7.0 | 8, 7.5, 7.5 | 7.67 | +0.67 |
