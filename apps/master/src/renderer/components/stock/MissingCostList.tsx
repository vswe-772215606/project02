import { Chip, Row, RowHeader, RowSub, Seam } from '@/components/blocks';
import type { MissingCostItem } from '@/api/stock';

const COLUMNS = '1fr 150px';

/** Dishes that have no tan narx yet (money rules D4). A row is a selection; the panel takes the number. */
export function MissingCostList({
  items,
  selectedId,
  onSelect,
}: {
  items: MissingCostItem[];
  selectedId: string | null;
  onSelect: (item: MissingCostItem) => void;
}) {
  return (
    <Seam className="content-start">
      <RowHeader columns={COLUMNS}>
        <span>Taom</span>
        <span>Holat</span>
      </RowHeader>

      {items.map((item) => (
        <Row key={item.id} columns={COLUMNS} selected={item.id === selectedId} onClick={() => onSelect(item)}>
          <span className="min-w-0 truncate">
            {item.name}
            <RowSub>
              {item.categoryName} · {item.counted ? 'Sanaladigan' : 'Sanoqsiz'}
            </RowSub>
          </span>
          <span>
            <Chip tone="owed">Tan narxsiz</Chip>
          </span>
        </Row>
      ))}
    </Seam>
  );
}
