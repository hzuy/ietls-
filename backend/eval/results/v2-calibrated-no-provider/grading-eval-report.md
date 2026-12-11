# Báo cáo Đánh giá Chất lượng Chấm điểm AI (Writing & Speaking)

- Ngày thực hiện: 2026-12-11T02:30:11.216Z

## IELTS Writing (30 bài × 3 lần = 90 lượt chấm)

- **Mô hình:** Chính = `gemini (gemini-3.5-flash-lite)` | Dự phòng = `groq (openai/gpt-oss-120b)`
- **MAE (trung bình 3 lần):** 0.35 band | **RMSE:** 0.448 band | **Bias (AI − Tham chiếu):** +0.183 band
- **Tỷ lệ lệch ≤ 0,5 band:** 26/30 (86.67%) | **≤ 1,0 band:** 29/30 (96.67%)
- **Tương quan Pearson (r):** 0.916 | **Spearman (ρ):** 0.898
- **Độ ổn định 3 lần chấm:** SD trung bình = 0.171 band | Trùng khít 3/3 lần = 15/30 (50%) | Chênh lệch max−min ≤ 0,5 band = 24/30 (80%)
- **Thời gian chấm AI thật:** min = 7.20s | TB = 68.89s | p50 = 53.31s | p95 = 141.92s | max = 227.40s

### Sai số theo từng tiêu chí (so với band tham chiếu của bài)
| Tiêu chí | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r |
|---|---:|---:|---:|---:|
| Task Achievement / Response (TA/TR) | 0.33 | +0.04 | 25/30 (83.33%) | 0.918 |
| Coherence & Cohesion (CC) | 0.55 | +0.32 | 20/30 (66.67%) | 0.860 |
| Lexical Resource (LR) | 0.28 | +0.06 | 28/30 (93.33%) | 0.911 |
| Grammatical Range & Accuracy (GRA) | 0.31 | +0.11 | 26/30 (86.67%) | 0.922 |

### Các ca lệch > 0,5 band (4 bài)
| Mã | Phân loại | Chủ đề | Điểm tham chiếu | 3 lần AI | TB AI | Sai số |
|---|---|---|---:|---|---:|---:|
| W29 | Task 2 | Scientific Research: Public vs Private Funding | 8.0 | 7.5, 6.5, 6.5 | 6.83 | -1.17 |
| W21 | Task 1 | University Student Enrollment Table | 6.5 | 7, 7.5, 7.5 | 7.33 | +0.83 |
| W08 | Task 2 | University Tuition Fees | 5.5 | 6.5, 6, 6 | 6.17 | +0.67 |
| W17 | Task 2 | Tourism and Local Culture | 6.5 | 7, 7, 7.5 | 7.17 | +0.67 |

## IELTS Speaking (20 bài × 3 lần = 60 lượt chấm)

- **Mô hình:** Chính = `gemini (gemini-3.5-flash-lite)` | Dự phòng = `groq (openai/gpt-oss-120b)`
- **MAE (trung bình 3 lần):** 0.4 band | **RMSE:** 0.494 band | **Bias (AI − Tham chiếu):** +0.217 band
- **Tỷ lệ lệch ≤ 0,5 band:** 14/20 (70%) | **≤ 1,0 band:** 20/20 (100%)
- **Tương quan Pearson (r):** 0.943 | **Spearman (ρ):** 0.955
- **Độ ổn định 3 lần chấm:** SD trung bình = 0.13 band | Trùng khít 3/3 lần = 9/20 (45%) | Chênh lệch max−min ≤ 0,5 band = 20/20 (100%)
- **Thời gian chấm AI thật:** min = 3.57s | TB = 51.92s | p50 = 40.71s | p95 = 101.27s | max = 140.11s

### Sai số theo từng tiêu chí (so với band tham chiếu của bài)
| Tiêu chí | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r |
|---|---:|---:|---:|---:|
| Fluency & Coherence (FC) | 0.42 | +0.23 | 14/20 (70%) | 0.960 |
| Lexical Resource (LR) | 0.29 | +0.11 | 18/20 (90%) | 0.938 |
| Grammatical Range & Accuracy (GRA) | 0.28 | +0.07 | 17/20 (85%) | 0.951 |
| Pronunciation (P — ước lượng từ transcript) | 0.52 | +0.03 | 11/20 (55%) | 0.915 |

### Các ca lệch > 0,5 band (6 bài)
| Mã | Phân loại | Chủ đề | Điểm tham chiếu | 3 lần AI | TB AI | Sai số |
|---|---|---|---:|---|---:|---:|
| S01 | Part 1 | Hometown & Daily Routine | 4.5 | 5.5, 5.5, 5.5 | 5.50 | +1.00 |
| S04 | Part 2 | A Memorable Trip | 5.0 | 6, 6, 5.5 | 5.83 | +0.83 |
| S02 | Part 2 | A Book You Enjoyed | 4.5 | 5, 5, 5.5 | 5.17 | +0.67 |
| S05 | Part 3 | Sports and Health | 5.0 | 6, 5.5, 5.5 | 5.67 | +0.67 |
| S19 | Part 2 | A Cultural Event You Attended | 7.5 | 7, 6.5, 7 | 6.83 | -0.67 |
| S20 | Part 3 | Media, Truth & Society | 8.0 | 7.5, 7.5, 7 | 7.33 | -0.67 |
