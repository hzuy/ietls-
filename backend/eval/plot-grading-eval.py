import json
from pathlib import Path
import numpy as np
import matplotlib.pyplot as plt

RESULTS_DIR = Path(__file__).parent / "results"
SUMMARY_PATH = RESULTS_DIR / "grading-eval-summary.json"
CHARTS_DIR = RESULTS_DIR / "charts"
CHARTS_DIR.mkdir(parents=True, exist_ok=True)

plt.rcParams["font.family"] = "DejaVu Sans"
plt.rcParams["axes.edgecolor"] = "#334155"
plt.rcParams["axes.linewidth"] = 0.8


def plot_skill_scatter_and_error(skill_data: dict, title_prefix: str, out_file: Path):
    items = skill_data["perItem"]
    refs = np.array([it["referenceBand"] for it in items], dtype=float)
    ais = np.array([it["meanAI"] for it in items], dtype=float)
    errs = ais - refs
    acc = skill_data["accuracyBySampleMean"]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(11.5, 4.8), dpi=300)

    # Panel 1: Scatter AI vs Reference with +-0.5 band corridor
    grid = np.linspace(4.0, 8.6, 100)
    ax1.fill_between(grid, grid - 0.5, grid + 0.5, color="#cbd5e1", alpha=0.45, label="Vùng chấp nhận (±0,5 band)")
    ax1.plot(grid, grid, "--", color="#475569", linewidth=1.2, label="Đường lý tưởng (AI = Tham chiếu)")

    within = np.abs(errs) <= 0.5
    in_view_out = (~within) & (ais >= 4.0)
    below_view = ais < 4.0

    ax1.scatter(refs[within], ais[within], color="#1d4ed8", s=52, alpha=0.88, edgecolors="white", linewidth=0.6,
                label=f"Đạt ≤ 0,5 band ({int(within.sum())}/{len(refs)})", zorder=4)
    if (~within).any():
        ax1.scatter(refs[in_view_out], ais[in_view_out], color="#dc2626", marker="D", s=48, alpha=0.9,
                    edgecolors="white", linewidth=0.6, label=f"Lệch > 0,5 band ({int((~within).sum())}/{len(refs)})", zorder=4)

    if below_view.any():
        for it in items:
            if it["meanAI"] < 4.0:
                ax1.annotate(
                    f"↓ Ngoại lệ {it['id']}: ref {it['referenceBand']:.1f} → AI {it['meanAI']:.1f}\n(lỗi tiền kiểm preCheckEssay)",
                    xy=(it["referenceBand"], 4.05),
                    xytext=(it["referenceBand"] + 0.35, 4.35),
                    fontsize=7.6, color="#b91c1c", fontweight="bold",
                    arrowprops=dict(arrowstyle="->", color="#dc2626", lw=1.1),
                    bbox=dict(boxstyle="round,pad=0.25", fc="#fef2f2", ec="#fca5a5", lw=0.8),
                    zorder=5,
                )

    ax1.set_xlim(4.0, 8.6)
    ax1.set_ylim(4.0, 8.6)
    ax1.set_xticks(np.arange(4.0, 8.6, 0.5))
    ax1.set_yticks(np.arange(4.0, 8.6, 0.5))
    ax1.set_xlabel("Điểm tham chiếu (Band)", fontsize=10, fontweight="bold")
    ax1.set_ylabel("Điểm trung bình AI qua 3 lần chấm (Band)", fontsize=10, fontweight="bold")
    ax1.set_title(
        f"{title_prefix}: Tương quan điểm AI và tham chiếu\n"
        f"(MAE = {acc['mae']:.2f}, r = {acc['pearsonR']:.3f}, ≤ 0,5 band = {acc['within05Rate']:.1f}%)",
        fontsize=10.5,
        fontweight="bold",
        pad=10,
    )
    ax1.grid(True, linestyle=":", alpha=0.5)
    ax1.legend(loc="upper left" if below_view.any() else "lower right", fontsize=8.3, frameon=True, framealpha=0.95)

    # Panel 2: Error distribution histogram
    in_range_errs = errs[errs >= -1.75]
    extreme_low = errs[errs < -1.75]
    bins = np.arange(-1.625, 2.125, 0.25)
    counts, _, _ = ax2.hist(in_range_errs, bins=bins, color="#2563eb", alpha=0.84, edgecolor="white", linewidth=0.8)
    ax2.axvline(0, color="#0f172a", linestyle="--", linewidth=1.2, label="Sai số = 0")
    ax2.axvline(-0.5, color="#dc2626", linestyle=":", linewidth=1.1, label="Ngưỡng ±0,5 band")
    ax2.axvline(0.5, color="#dc2626", linestyle=":", linewidth=1.1)
    ax2.set_ylim(0, max(counts.max() if len(counts) else 5, 5) * 1.24)
    if len(extreme_low):
        ax2.text(
            0.03, 0.72,
            f"← {len(extreme_low)} ca ngoại lệ ở −4,0 band\n(W07 — lỗi tiền kiểm Task 1)",
            transform=ax2.transAxes, fontsize=7.8, color="#b91c1c", fontweight="bold",
            bbox=dict(boxstyle="round,pad=0.3", fc="#fef2f2", ec="#fca5a5", lw=0.8),
        )
    ax2.set_xlabel("Sai số (Điểm AI − Điểm tham chiếu)", fontsize=10, fontweight="bold")
    ax2.set_ylabel("Số lượng bài", fontsize=10, fontweight="bold")
    ax2.set_title(
        f"{title_prefix}: Phân bố sai số chấm điểm\n"
        f"(Bias = {acc['meanBias']:+.2f} band, RMSE = {acc['rmse']:.2f})",
        fontsize=10.5,
        fontweight="bold",
        pad=10,
    )
    ax2.grid(True, axis="y", linestyle=":", alpha=0.5)
    ax2.legend(loc="upper left", fontsize=8.5, frameon=True, framealpha=0.95)

    plt.tight_layout()
    fig.savefig(out_file, dpi=300, bbox_inches="tight")
    plt.close(fig)


def plot_stability(summary: dict, out_file: Path):
    skills = []
    exact_rates = []
    within05_rates = []
    mean_sds = []

    for key, label in [("writing", "IELTS Writing\n(30 bài × 3 lần)"), ("speaking", "IELTS Speaking\n(20 bài × 3 lần)")]:
        if not summary.get(key):
            continue
        st = summary[key]["stability3Runs"]
        skills.append(label)
        exact_rates.append(st["exactAll3Rate"])
        within05_rates.append(st["rangeWithin05Rate"])
        mean_sds.append(st["meanStdDev"])

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.5, 4.4), dpi=300)
    x = np.arange(len(skills))
    w = 0.34

    b1 = ax1.bar(x - w / 2, exact_rates, w, label="Trùng khít tuyệt đối 3/3 lần (chênh = 0)", color="#1d4ed8")
    b2 = ax1.bar(x + w / 2, within05_rates, w, label="Biên độ max − min ≤ 0,5 band", color="#10b981")
    ax1.set_ylim(0, 124)
    ax1.set_xticks(x)
    ax1.set_xticklabels(skills, fontsize=9.5, fontweight="bold")
    ax1.set_ylabel("Tỷ lệ (%)", fontsize=10, fontweight="bold")
    ax1.set_title("Độ ổn định điểm số qua 3 lần chấm lặp", fontsize=10.5, fontweight="bold", pad=10)
    ax1.grid(True, axis="y", linestyle=":", alpha=0.5)
    ax1.legend(loc="upper right", fontsize=8.5)
    for bars in (b1, b2):
        for bar in bars:
            h = bar.get_height()
            ax1.annotate(f"{h:.1f}%", (bar.get_x() + bar.get_width() / 2, h),
                         xytext=(0, 3), textcoords="offset points", ha="center", va="bottom", fontsize=8.5, fontweight="bold")

    b3 = ax2.bar(x, mean_sds, width=0.42, color="#6366f1")
    ax2.set_ylim(0, max(mean_sds + [0.3]) * 1.45)
    ax2.set_xticks(x)
    ax2.set_xticklabels(skills, fontsize=9.5, fontweight="bold")
    ax2.set_ylabel("Độ lệch chuẩn trung bình (Band)", fontsize=10, fontweight="bold")
    ax2.set_title("Độ lệch chuẩn (SD) giữa 3 lần chấm", fontsize=10.5, fontweight="bold", pad=10)
    ax2.grid(True, axis="y", linestyle=":", alpha=0.5)
    for bar in b3:
        h = bar.get_height()
        ax2.annotate(f"{h:.3f}", (bar.get_x() + bar.get_width() / 2, h),
                     xytext=(0, 3), textcoords="offset points", ha="center", va="bottom", fontsize=9, fontweight="bold")

    plt.tight_layout()
    fig.savefig(out_file, dpi=300, bbox_inches="tight")
    plt.close(fig)


def main():
    with SUMMARY_PATH.open("r", encoding="utf-8") as f:
        summary = json.load(f)

    if summary.get("writing"):
        plot_skill_scatter_and_error(summary["writing"], "IELTS Writing", CHARTS_DIR / "writing-scatter-and-error.png")
    if summary.get("speaking"):
        plot_skill_scatter_and_error(summary["speaking"], "IELTS Speaking", CHARTS_DIR / "speaking-scatter-and-error.png")
    plot_stability(summary, CHARTS_DIR / "grading-stability-3runs.png")
    print("Charts generated in:", CHARTS_DIR)


if __name__ == "__main__":
    main()
