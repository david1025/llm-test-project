# 仓库v1独立验收

使用 Python 3 标准库：

```sh
python tools/validators/verify_0xai.py runs/kimi-k3.2-flash/warehouse/v1/2026-12-23-01/evaluation/record.json.gz
python tools/validators/verify_gpt_record.py runs/gpt-6.3-astra/warehouse/v1/2026-12-23-01/evaluation/record.json.gz
python tools/validators/verify_ds_record.py runs/deepseek-v4.1-flash-1214/warehouse/v1/2026-12-23-01/evaluation/record.json.gz
```

适配器公开，缺失的初始状态或计数由已知条件明确重建；不能补造其他缺失数据。评估记录正确性，不证明不存在刻意造假。

完整原始记录使用无损 gzip 压缩存放；脚本直接读取，解压后的SHA256与原始记录一致。
