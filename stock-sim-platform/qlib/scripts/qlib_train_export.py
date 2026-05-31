#!/usr/bin/env python3
"""
Train a Qlib LightGBM + Alpha158 model and export the latest prediction signals.

Run from the project root:
  python qlib/scripts/qlib_train_export.py \
    --provider-uri ~/.qlib/qlib_data/cn_data \
    --output qlib/signals/latest.json
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd


def normalize_to_app_symbol(instrument: str) -> str:
    value = str(instrument).strip()
    upper = value.upper()
    if upper.startswith("SH") and len(upper) >= 8:
        return f"sh{upper[-6:]}"
    if upper.startswith("SZ") and len(upper) >= 8:
        return f"sz{upper[-6:]}"
    if upper.startswith("BJ") and len(upper) >= 8:
        return f"bj{upper[-6:]}"
    code = "".join(ch for ch in upper if ch.isdigit())[-6:]
    if code.startswith(("5", "6", "9")):
        return f"sh{code}"
    if code.startswith(("0", "1", "2", "3")):
        return f"sz{code}"
    if code.startswith(("4", "8")):
        return f"bj{code}"
    return value.lower()


def latest_scores(pred: pd.Series | pd.DataFrame) -> pd.DataFrame:
    if isinstance(pred, pd.DataFrame):
        series = pred.iloc[:, 0]
    else:
        series = pred

    frame = series.rename("score").reset_index()
    if "datetime" not in frame.columns or "instrument" not in frame.columns:
        raise ValueError("Qlib prediction must include datetime and instrument indexes")
    latest_date = frame["datetime"].max()
    frame = frame[frame["datetime"] == latest_date].copy()
    frame = frame.sort_values("score", ascending=False).reset_index(drop=True)
    frame["rank"] = frame.index + 1
    return frame


def action_for_score(score: float, buy_cutoff: float, sell_cutoff: float) -> str:
    if score >= buy_cutoff:
        return "BUY"
    if score <= sell_cutoff:
        return "SELL"
    return "HOLD"


def confidence_for_score(score: float, max_abs_score: float) -> float:
    if max_abs_score <= 0:
        return 0.5
    return round(min(abs(score) / max_abs_score, 1.0), 4)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--provider-uri", default="~/.qlib/qlib_data/cn_data")
    parser.add_argument("--market", default="csi300")
    parser.add_argument("--start-time", default="2018-01-01")
    parser.add_argument("--end-time", default=None)
    parser.add_argument("--fit-start-time", default="2018-01-01")
    parser.add_argument("--fit-end-time", default="2024-12-31")
    parser.add_argument("--train-start", default="2018-01-01")
    parser.add_argument("--train-end", default="2023-12-31")
    parser.add_argument("--valid-start", default="2024-01-01")
    parser.add_argument("--valid-end", default="2024-12-31")
    parser.add_argument("--test-start", default="2025-01-01")
    parser.add_argument("--test-end", default=None)
    parser.add_argument("--buy-quantile", type=float, default=0.8)
    parser.add_argument("--sell-quantile", type=float, default=0.2)
    parser.add_argument("--top-n", type=int, default=80)
    parser.add_argument("--output", default="qlib/signals/latest.json")
    args = parser.parse_args()

    import qlib
    from qlib.config import REG_CN
    from qlib.contrib.data.handler import Alpha158
    from qlib.contrib.model.gbdt import LGBModel
    from qlib.data.dataset import DatasetH

    end_time = args.end_time or datetime.now().strftime("%Y-%m-%d")
    test_end = args.test_end or end_time

    qlib.init(provider_uri=args.provider_uri, region=REG_CN)

    handler = Alpha158(
        start_time=args.start_time,
        end_time=end_time,
        fit_start_time=args.fit_start_time,
        fit_end_time=args.fit_end_time,
        instruments=args.market,
    )
    dataset = DatasetH(
        handler=handler,
        segments={
            "train": (args.train_start, args.train_end),
            "valid": (args.valid_start, args.valid_end),
            "test": (args.test_start, test_end),
        },
    )
    model = LGBModel(
        loss="mse",
        colsample_bytree=0.8879,
        learning_rate=0.05,
        subsample=0.8789,
        lambda_l1=205.6999,
        lambda_l2=580.9768,
        max_depth=8,
        num_leaves=210,
        num_threads=8,
    )
    model.fit(dataset)
    pred = model.predict(dataset, segment="test")
    frame = latest_scores(pred)

    buy_cutoff = frame["score"].quantile(args.buy_quantile)
    sell_cutoff = frame["score"].quantile(args.sell_quantile)
    max_abs_score = float(frame["score"].abs().max() or 0)

    signals = []
    for row in frame.head(args.top_n).itertuples(index=False):
        score = float(row.score)
        action = action_for_score(score, buy_cutoff, sell_cutoff)
        signals.append(
            {
                "symbol": normalize_to_app_symbol(row.instrument),
                "score": round(score, 8),
                "rank": int(row.rank),
                "action": action,
                "confidence": confidence_for_score(score, max_abs_score),
                "reason": f"Qlib Alpha158 LightGBM prediction; latest_date={row.datetime}",
            }
        )

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "model": "Qlib-LightGBM-Alpha158",
        "horizon": "next_1d_return",
        "signals": signals,
    }

    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Exported {len(signals)} signals to {output}")


if __name__ == "__main__":
    main()
