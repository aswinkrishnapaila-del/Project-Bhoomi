"""Export PyTorch U-Net checkpoint to quantized ONNX and validate numerical parity."""

from __future__ import annotations

import argparse
import inspect
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
import segmentation_models_pytorch as smp
import torch
import torch.nn as nn
from onnxruntime.quantization import QuantType, quantize_dynamic


class BhoomiOnnxWrapper(nn.Module):
    """Wraps U-Net logits with Sigmoid so ONNX outputs `[0, 1]` probabilities directly."""

    def __init__(self, unet: nn.Module) -> None:
        super().__init__()
        self.unet = unet
        self.sigmoid = nn.Sigmoid()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.sigmoid(self.unet(x))


def export_and_quantize(
    checkpoint_path: Path,
    output_onnx_path: Path,
    *,
    opset_version: int = 17,
) -> None:
    ckpt = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    unet = smp.Unet(
        encoder_name="mobilenet_v2",
        encoder_weights=None,
        in_channels=int(ckpt.get("in_channels", 5)),
        classes=1,
    )
    unet.load_state_dict(ckpt["model_state_dict"])
    unet.eval()

    wrapped = BhoomiOnnxWrapper(unet).eval()
    dummy = torch.randn(1, 5, 256, 256, dtype=torch.float32)

    output_onnx_path.parent.mkdir(parents=True, exist_ok=True)
    fp32_path = output_onnx_path.with_suffix(".fp32.onnx")

    export_kwargs: dict[str, object] = {
        "export_params": True,
        "opset_version": opset_version,
        "do_constant_folding": True,
        "input_names": ["input"],
        "output_names": ["prob"],
        "dynamic_axes": {"input": {0: "batch"}, "prob": {0: "batch"}},
    }
    if "dynamo" in inspect.signature(torch.onnx.export).parameters:
        export_kwargs["dynamo"] = False

    torch.onnx.export(wrapped, dummy, str(fp32_path), **export_kwargs)

    with torch.no_grad():
        pt_out = wrapped(dummy).numpy()

    fp32_sess = ort.InferenceSession(str(fp32_path), providers=["CPUExecutionProvider"])
    fp32_out = fp32_sess.run(None, {"input": dummy.numpy()})[0]
    if not np.allclose(pt_out, fp32_out, atol=1e-4, rtol=1e-3):
        max_diff = float(np.max(np.abs(pt_out - fp32_out)))
        raise RuntimeError(f"FP32 ONNX parity check failed (max_diff={max_diff:.6f}).")

    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(output_onnx_path),
        weight_type=QuantType.QUInt8,
    )
    fp32_path.unlink(missing_ok=True)

    size_mb = output_onnx_path.stat().st_size / (1024 * 1024)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    quant_sess = ort.InferenceSession(
        str(output_onnx_path),
        sess_options=opts,
        providers=["CPUExecutionProvider"],
    )

    latencies_ms: list[float] = []
    quant_out = None
    for _ in range(10):
        t0 = time.perf_counter()
        quant_out = quant_sess.run(None, {"input": dummy.numpy()})[0]
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    mae = float(np.mean(np.abs(pt_out - quant_out)))
    print(
        f"Exported quantized ONNX to {output_onnx_path} "
        f"({size_mb:.2f} MB | parity_mae={mae:.5f} | median_latency={np.median(latencies_ms):.1f}ms)"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Export best U-Net checkpoint to ONNX.")
    parser.add_argument(
        "--checkpoint",
        type=Path,
        default=Path("training/checkpoints/best_unet.pt"),
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("models/bhoomi_unet.onnx"),
    )
    args = parser.parse_args()
    export_and_quantize(args.checkpoint, args.output)


if __name__ == "__main__":
    main()
