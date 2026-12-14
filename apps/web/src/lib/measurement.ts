// Mirror the measurement service's units and bounds before generating a signed CSV.
export interface MeasurementRow {
  asset_id: string;
  batch_id?: string;
  chemistry: string;
  model: string;
  condition?: string;
  capacity_mah: number;
  resistance_uohm: number;
  voltage_mv: number;
  temperature_c: number;
}

export function measurementIssue(row: MeasurementRow, batchId: string): string {
  if (typeof row?.asset_id !== 'string' || !row.asset_id.trim() || !batchId ||
      (row.batch_id != null && row.batch_id !== batchId)) return '请核对电芯及所属批次。';
  if (row.chemistry !== 'LFP' && row.chemistry !== 'TERNARY') return '量测筛查仅支持磷酸铁锂和三元锂电芯。';
  if (typeof row.model !== 'string' || !row.model.trim() || row.model.length > 100) return '请核对电芯型号。';
  if (row.condition != null && (typeof row.condition !== 'string' || !row.condition.trim() || row.condition.length > 100))
    return '请核对检测工况。';
  const { capacity_mah: capacity, resistance_uohm: resistance, voltage_mv: voltage, temperature_c: temperature } = row;
  if (!Number.isFinite(capacity) || capacity <= 0 || capacity > 1_000_000) return '容量须大于 0 且不超过 1,000,000 mAh。';
  if (!Number.isFinite(resistance) || resistance <= 0 || resistance > 10_000_000) return '内阻须大于 0 且不超过 10,000,000 μΩ。';
  if (!Number.isFinite(voltage) || voltage <= 0 || voltage > 10_000) return '电压须大于 0 且不超过 10,000 mV。';
  if (!Number.isFinite(temperature) || temperature < -80 || temperature > 150) return '温度须在 -80 至 150 ℃ 之间。';
  return '';
}
