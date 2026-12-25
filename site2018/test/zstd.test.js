import assert from 'node:assert/strict';
import test from 'node:test';
import { unzstd } from '../src/zstd.js';

const PARTS = Buffer.from('KLUv/WCbFqUVAHpBlAcSsKWQA1yBYymwKXPnJowLknwCeABxAHIAlFmDrPH8kGGIOrJ3iYkwhb1Rk5fVfzVcCGnDsFAq4eqe3zMSqC3Eg6Wwc/g9fZBRTDGiJxIN6yPjhlr8JgheqtJ7mDNYJF2EOBdPxXHNLDxUjjEGudubs08TgsJo5H0SjmApkRHWDYv3uEYjAAiCgYEgCAYEBgEB/dw4OQvSdHbIGaKOrcsmIowKu0RLyhr8eYcKIcUmwqSIROXx/ZEJ1BbiY0PIThz+Th3kiimGlsgaFj8cS2jFLQI/0tJ7mEcwJbJoiGPxK45rRuFTY4wJQ+Vtbf6bMLImi6BkWIulD49C0GcNchL6cPnDSejl7oxZkEbmhphx0XTGvmgiTGFnVEhZg/93hiGkzcJBoUTl6e2RB462oLjYCTuHX6YNYsUUM7SIGtYnxgwVcYvAXzqlp4fNFxwSLkKcil2545oJl7oxxiCXtqa/CWFGnihiVMhETYs8RiHoXyfISVjv6iDXuzo3C6KGs4SUIercnstEmMIeUZIia4Pv98MJIW0UHiUkKvHI3REHaouzEnYOP6cSpApPMadHpGF9No5QilsjmLf0pfcwV/AksQhxRNyKHb9mJlzVGGOQsxWznyc8zOWZRFAyq8PCxygE3euDAYGcqCEMm987cXNZ1hEwCAGDCG4/sC/RZbnlZ+HULzOzyNellCaNS8G/BIbQF67jSqE5cvmUbioxHR4kPu8T2iNNYiWUfqH9wnsYzxNKPp/aHzzj7XUz9S1ih5vr4LfFY1LevDtPIReqREuml5NayrCEexNRUcp0aVDS+SOE/tzlZqxbVqarHyqKTfu3i53vlIAU5/o2KHX0VfZ5xLxRExEtvlAd3Zu88CFx3ADLgmPrvMEKwBSAGYApANgNTgicEJwwOEEoP3CC9VcB', 'base64');
const REPEAT = Buffer.from('KLUv/WBwFk0AABBhYgEAa1fvsA==', 'base64');
const parts = Array.from({ length: 400 }, (_, i) => `Part ${(i * 7919) % 1000} at ${i % 13}, `).join('');

test('places packed by a newer Studio are unpacked without help from Node', () => {
  assert.equal(unzstd(PARTS, parts.length).toString(), parts);
  assert.equal(unzstd(REPEAT, 6000).toString(), 'ab'.repeat(3000));
  assert.equal(unzstd(Buffer.from('KLUv/SAFKQAAaGVsbG8=', 'base64'), 5).toString(), 'hello');
});

test('damaged data is refused', () => {
  assert.throws(() => unzstd(PARTS.subarray(0, 60), parts.length));
  assert.throws(() => unzstd(PARTS, parts.length + 1));
  assert.throws(() => unzstd(Buffer.from('not packed at all'), 10));
});
