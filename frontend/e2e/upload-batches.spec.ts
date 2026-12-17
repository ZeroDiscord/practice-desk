import { expect, test } from '@playwright/test'
import { uploadBatches } from '../src/features/documents/upload-batches'

test('splits validated uploads by bytes and file count without losing queue positions', () => {
  const mib = 1024 * 1024
  const sizes = [12, 12, 12, 12, 12, 3, 1, 12]
  const files = sizes.map((size) => ({ upload: { size: size * mib } }))
  const batches = [...uploadBatches(files)]
  expect(batches.map(({ start, chunk }) => [start, chunk.length])).toEqual([[0, 6], [6, 2]])
  expect(batches.flatMap(({ chunk }) => chunk)).toEqual(files)
  const small = Array.from({ length: 51 }, () => ({ upload: { size: 128 } }))
  expect([...uploadBatches(small)].map(({ chunk }) => chunk.length)).toEqual([50, 1])
  expect([...uploadBatches([])]).toEqual([])
})
