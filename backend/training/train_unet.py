"""Train a MobileNetV2-UNet deforestation detector on 5-channel Sentinel-2 patches."""

from __future__ import annotations

import argparse
from pathlib import Path

import segmentation_models_pytorch as smp
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, random_split

from training.dataset import create_pytorch_dataset


def build_unet_model() -> nn.Module:
    """Create lightweight MobileNetV2-UNet accepting 5-channel `[B04, B03, B02, B08, dNDVI]`."""
    return smp.Unet(
        encoder_name="mobilenet_v2",
        encoder_weights="imagenet",
        in_channels=5,
        classes=1,
    )


def compute_iou_f1(logits: torch.Tensor, targets: torch.Tensor, eps: float = 1e-6) -> tuple[float, float]:
    preds = (torch.sigmoid(logits) >= 0.5).float()
    tp = float((preds * targets).sum().item())
    fp = float((preds * (1.0 - targets)).sum().item())
    fn = float(((1.0 - preds) * targets).sum().item())
    iou = (tp + eps) / (tp + fp + fn + eps)
    f1 = (2.0 * tp + eps) / (2.0 * tp + fp + fn + eps)
    return iou, f1


def train(
    data_dir: Path,
    checkpoint_path: Path,
    *,
    epochs: int = 25,
    batch_size: int = 8,
    lr: float = 3e-4,
    num_workers: int = 0,
) -> None:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    dataset = create_pytorch_dataset(data_dir, augment=True)
    if len(dataset) == 0:
        raise RuntimeError(f"No .npz training samples found in {data_dir}.")

    val_size = max(1, int(round(len(dataset) * 0.2)))
    train_size = max(1, len(dataset) - val_size)
    if train_size + val_size > len(dataset):
        train_ds = dataset
        val_ds = dataset
    else:
        train_ds, val_ds = random_split(dataset, [train_size, val_size])

    train_loader = DataLoader(
        train_ds,
        batch_size=min(batch_size, len(train_ds)),
        shuffle=True,
        num_workers=num_workers,
    )
    val_loader = DataLoader(
        val_ds,
        batch_size=min(batch_size, len(val_ds)),
        shuffle=False,
        num_workers=num_workers,
    )

    model = build_unet_model().to(device)
    bce_loss = nn.BCEWithLogitsLoss()
    dice_loss = smp.losses.DiceLoss(mode="binary", from_logits=True)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)

    checkpoint_path.parent.mkdir(parents=True, exist_ok=True)
    best_val_iou = -1.0

    for epoch in range(1, epochs + 1):
        model.train()
        train_loss_total = 0.0
        for x, y in train_loader:
            x, y = x.to(device), y.to(device)
            optimizer.zero_grad()
            logits = model(x)
            loss = 0.5 * bce_loss(logits, y) + 0.5 * dice_loss(logits, y)
            loss.backward()
            optimizer.step()
            train_loss_total += float(loss.item())

        scheduler.step()

        model.eval()
        ious: list[float] = []
        f1s: list[float] = []
        with torch.no_grad():
            for x, y in val_loader:
                x, y = x.to(device), y.to(device)
                logits = model(x)
                iou, f1 = compute_iou_f1(logits, y)
                ious.append(iou)
                f1s.append(f1)

        val_iou = sum(ious) / len(ious)
        val_f1 = sum(f1s) / len(f1s)
        avg_loss = train_loss_total / max(len(train_loader), 1)
        print(
            f"Epoch {epoch:02d}/{epochs} | loss={avg_loss:.4f} | val_iou={val_iou:.4f} | val_f1={val_f1:.4f}"
        )

        if val_iou >= best_val_iou:
            best_val_iou = val_iou
            torch.save(
                {
                    "model_state_dict": model.state_dict(),
                    "epoch": epoch,
                    "val_iou": val_iou,
                    "val_f1": val_f1,
                    "in_channels": 5,
                },
                checkpoint_path,
            )

    print(f"Saved best checkpoint ({best_val_iou:.4f} IoU) to {checkpoint_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Train Project Bhoomi U-Net model.")
    parser.add_argument("--data-dir", type=Path, default=Path("training/data"))
    parser.add_argument(
        "--checkpoint",
        type=Path,
        default=Path("training/checkpoints/best_unet.pt"),
    )
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--num-workers", type=int, default=0)
    args = parser.parse_args()

    train(
        args.data_dir,
        args.checkpoint,
        epochs=args.epochs,
        batch_size=args.batch_size,
        lr=args.lr,
        num_workers=args.num_workers,
    )


if __name__ == "__main__":
    main()
