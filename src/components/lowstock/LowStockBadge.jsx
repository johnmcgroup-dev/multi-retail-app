import { countLowStock } from '../../db/lowStock';

// A small reminder in the top bar: how many products are low (at the branch being
// worked in), and a way to open the list. Shows nothing when everything is fine.
export default function LowStockBadge({ onClick }) {
  const n = countLowStock();
  if (n === 0) return null;
  return (
    <button className="link-btn danger" onClick={onClick}>
      {n} low on stock
    </button>
  );
}
