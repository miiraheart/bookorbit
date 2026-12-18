import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { seriesIndexOrderBy } from '../../../common/utils/series-index-sql.utils';
import { readingOrderBy, type SeriesOrderColumns } from './reading-order-sql';

const dialect = new PgDialect();
const columns: SeriesOrderColumns = {
  seriesId: sql.raw('bsm.series_id'),
  index: sql.raw('bsm.series_index'),
  unit: sql.raw('bsm.series_unit'),
  volume: sql.raw('bsm.series_volume_index'),
};
const render = (parts: ReturnType<typeof readingOrderBy>) => dialect.sqlToQuery(sql.join(parts, sql`, `));

describe('readingOrderBy', () => {
  it('is plain series order for a reader who moved nothing, so the series index still serves it', () => {
    expect(render(readingOrderBy(new Map(), columns, 'ASC'))).toEqual(render(seriesIndexOrderBy(columns.index, columns.unit, columns.volume, 'ASC')));
  });

  it('places a moved volume by the position it is read after, on the volume line of its own series only', () => {
    const { sql: text, params } = render(readingOrderBy(new Map([[42, [{ position: '0', root: '10', ordinal: 1 }]]]), columns, 'ASC'));

    expect(text).toContain("bsm.series_unit NOT IN ('chapter', 'issue')");
    expect(text).toContain('bsm.series_id = $1');
    expect(params).toEqual(expect.arrayContaining([42, '0', '10']));
  });
});
