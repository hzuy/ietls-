# Báo cáo Đánh giá Chất lượng Chấm điểm AI (Writing & Speaking)

- Ngày thực hiện: 2026-12-11T03:31:39.253Z

## IELTS Writing (30 bài × 3 lần = 90 lượt chấm)

- **Mô hình:** Chính = `gemini (gemini-3.5-flash-lite)` | Dự phòng = `groq (openai/gpt-oss-120b)`
- **MAE (trung bình 3 lần):** 0.278 band | **RMSE:** 0.385 band | **Bias (AI − Tham chiếu):** +0.089 band
- **Tỷ lệ lệch ≤ 0,5 band:** 28/30 (93.33%) | **≤ 1,0 band:** 30/30 (100%)
- **Tương quan Pearson (r):** 0.934 | **Spearman (ρ):** 0.964
- **Độ ổn định 3 lần chấm:** SD trung bình = 0.055 band | Trùng khít 3/3 lần = 23/30 (76.67%) | Chênh lệch max−min ≤ 0,5 band = 30/30 (100%)
- **Thời gian chấm AI thật:** min = 10.84s | TB = 17.71s | p50 = 16.46s | p95 = 32.11s | max = 47.66s

### Phân tách kết quả theo nhà cung cấp AI (trên từng lượt chấm)
| Nhà cung cấp | Số lượt | Tỷ lệ | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r | Thời gian TB |
|---|---:|---:|---:|---:|---:|---:|---:|
| Gemini | 90/90 | 100% | 0.28 | +0.09 | 86/90 (95.56%) | 0.926 | 17.71s |

### Sai số theo từng tiêu chí (so với band tham chiếu của bài)
| Tiêu chí | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r |
|---|---:|---:|---:|---:|
| Task Achievement / Response (TA/TR) | 0.27 | +0.00 | 28/30 (93.33%) | 0.934 |
| Coherence & Cohesion (CC) | 0.49 | +0.23 | 23/30 (76.67%) | 0.875 |
| Lexical Resource (LR) | 0.25 | +0.01 | 28/30 (93.33%) | 0.935 |
| Grammatical Range & Accuracy (GRA) | 0.26 | +0.06 | 28/30 (93.33%) | 0.937 |

### Các ca lệch > 0,5 band (2 bài)
| Mã | Phân loại | Chủ đề | Điểm tham chiếu | 3 lần AI | TB AI | Sai số |
|---|---|---|---:|---|---:|---:|
| W29 | Task 2 | Scientific Research: Public vs Private Funding | 8.0 | 7, 7.5, 7 | 7.17 | -0.83 |
| W30 | Task 2 | Meritocracy & Educational Inequality | 8.0 | 7, 7.5, 7 | 7.17 | -0.83 |

## IELTS Speaking (20 bài × 3 lần = 60 lượt chấm)

- **Mô hình:** Chính = `gemini (gemini-3.5-flash-lite)` | Dự phòng = `groq (openai/gpt-oss-120b)`
- **MAE (trung bình 3 lần):** 0.375 band | **RMSE:** 0.496 band | **Bias (AI − Tham chiếu):** +0.192 band
- **Tỷ lệ lệch ≤ 0,5 band:** 16/20 (80%) | **≤ 1,0 band:** 20/20 (100%)
- **Tương quan Pearson (r):** 0.934 | **Spearman (ρ):** 0.933
- **Độ ổn định 3 lần chấm:** SD trung bình = 0.071 band | Trùng khít 3/3 lần = 14/20 (70%) | Chênh lệch max−min ≤ 0,5 band = 20/20 (100%)
- **Thời gian chấm AI thật:** min = 3.37s | TB = 17.41s | p50 = 14.83s | p95 = 30.40s | max = 44.81s

### Phân tách kết quả theo nhà cung cấp AI (trên từng lượt chấm)
| Nhà cung cấp | Số lượt | Tỷ lệ | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r | Thời gian TB |
|---|---:|---:|---:|---:|---:|---:|---:|
| Gemini | 60/60 | 100% | 0.38 | +0.19 | 51/60 (85%) | 0.912 | 17.41s |

### Sai số theo từng tiêu chí (so với band tham chiếu của bài)
| Tiêu chí | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r |
|---|---:|---:|---:|---:|
| Fluency & Coherence (FC) | 0.38 | +0.18 | 15/20 (75%) | 0.932 |
| Lexical Resource (LR) | 0.28 | +0.06 | 18/20 (90%) | 0.956 |
| Grammatical Range & Accuracy (GRA) | 0.25 | +0.05 | 18/20 (90%) | 0.963 |
| Pronunciation (P — ước lượng từ transcript) | 0.51 | +0.04 | 12/20 (60%) | 0.881 |

### Các ca lệch > 0,5 band (4 bài)
| Mã | Phân loại | Chủ đề | Điểm tham chiếu | 3 lần AI | TB AI | Sai số |
|---|---|---|---:|---|---:|---:|
| S01 | Part 1 | Hometown & Daily Routine | 4.5 | 5.5, 5.5, 5.5 | 5.50 | +1.00 |
| S04 | Part 2 | A Memorable Trip | 5.0 | 6, 6, 6 | 6.00 | +1.00 |
| S19 | Part 2 | A Cultural Event You Attended | 7.5 | 6.5, 7, 6.5 | 6.67 | -0.83 |
| S05 | Part 3 | Sports and Health | 5.0 | 5.5, 5.5, 6 | 5.67 | +0.67 |
