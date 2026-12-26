'use client';

import { useCallback, useMemo, useState } from 'react';
import type { GridFilterModel, GridRowId } from '@mui/x-data-grid';

export type GridFilter<T> = {
  rows: T[];
  model: GridFilterModel | undefined;
  update: (model?: GridFilterModel, ids?: GridRowId[]) => void;
};

// 열 필터가 없을 때와 결과가 0건일 때를 구분합니다. 페이지를 넘겨도 필터 범위는 같습니다.
export function useGridFilteredRows<T extends { id: string }>(
  rows: T[]
): GridFilter<T> {
  const [filter, setFilter] = useState<{
    model: GridFilterModel;
    ids: Set<GridRowId>;
  } | null>(null);
  const update = useCallback(
    (model?: GridFilterModel, ids: GridRowId[] = []) => {
      setFilter((current) => {
        if (
          !model ||
          (!model.items.length && !model.quickFilterValues?.length)
        ) {
          return null;
        }
        if (
          current?.model === model &&
          current.ids.size === ids.length &&
          ids.every((id) => current.ids.has(id))
        ) {
          return current;
        }
        return { model, ids: new Set(ids) };
      });
    },
    []
  );
  const filtered = useMemo(
    () => (filter ? rows.filter((row) => filter.ids.has(row.id)) : rows),
    [filter, rows]
  );
  return { rows: filtered, model: filter?.model, update };
}
