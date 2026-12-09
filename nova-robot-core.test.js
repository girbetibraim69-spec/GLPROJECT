import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOVA_CAMERA_STATES,
  NOVA_QUOTE_MODE_THRESHOLD,
  computeScrollProgress,
  evaluateRobotPose,
  evaluateBlinkScaleY,
  getNovaRailState,
  NOVA_PROMPT_LIST,
  NOVA_CAROUSEL_TABS,
  NOVA_EDITORIAL_REVIEWS,
} from './nova-robot-core.js';

test('computeScrollProgress maps top, mid, and bottom of document cleanly into [0, 2]', () => {
  assert.equal(computeScrollProgress(0, 900, 2700), 0);
  assert.equal(computeScrollProgress(900, 900, 2700), 1);
  assert.equal(computeScrollProgress(1800, 900, 2700), 2);
  // Clamps out-of-range scroll values safely
  assert.equal(computeScrollProgress(-200, 900, 2700), 0);
  assert.equal(computeScrollProgress(9999, 900, 2700), 2);
});

test('evaluateRobotPose interpolates Intro -> Product -> Reviews, mobile zoom, pointer, and quote mode', () => {
  const intro = evaluateRobotPose({ progress: 0, viewportWidth: 1440, pointerX: 0, pointerY: 0, elapsedSec: 0 });
  assert.equal(intro.camZ, NOVA_CAMERA_STATES.intro.camZ);
  assert.equal(intro.camY, NOVA_CAMERA_STATES.intro.camY);
  assert.equal(intro.headRoll, NOVA_CAMERA_STATES.intro.headRoll);
  assert.equal(intro.quoteMode, false);
  assert.equal(intro.sectionIndex, 0);

  const product = evaluateRobotPose({ progress: 1, viewportWidth: 1440, pointerX: 0, pointerY: 0, elapsedSec: 0 });
  assert.equal(product.camZ, NOVA_CAMERA_STATES.product.camZ);
  assert.equal(product.camY, NOVA_CAMERA_STATES.product.camY);
  assert.equal(product.headRoll, 0);
  assert.equal(product.quoteMode, false);
  assert.equal(product.sectionIndex, 1);

  const reviews = evaluateRobotPose({
    progress: NOVA_QUOTE_MODE_THRESHOLD + 0.1,
    viewportWidth: 1440,
    pointerX: 1,
    pointerY: -1,
    elapsedSec: 0,
  });
  assert.equal(reviews.quoteMode, true);
  assert.equal(reviews.sectionIndex, 2);
  assert.ok(Math.abs(reviews.camX - 0.25) < 1e-6);
  assert.ok(Math.abs(reviews.camY - (NOVA_CAMERA_STATES.reviews.camY + 0.1)) < 1e-6);

  const mobile = evaluateRobotPose({ progress: 0, viewportWidth: 420, pointerX: 0, pointerY: 0, elapsedSec: 0 });
  assert.ok(Math.abs(mobile.camZ - NOVA_CAMERA_STATES.intro.camZ * 1.25) < 1e-6);
});

test('evaluateBlinkScaleY squashes to 0.10 at midpoint and returns to 1.0 cleanly', () => {
  assert.equal(evaluateBlinkScaleY(0, 0.18), 1);
  assert.ok(Math.abs(evaluateBlinkScaleY(0.09, 0.18) - 0.1) < 1e-6);
  assert.equal(evaluateBlinkScaleY(0.18, 0.18), 1);
  assert.equal(evaluateBlinkScaleY(0.5, 0.18), 1);
});

test('getNovaRailState and editorial content arrays match spec structure', () => {
  assert.deepEqual(getNovaRailState(0), { index: 0, topPercent: 0, label: 'INTRO' });
  assert.deepEqual(getNovaRailState(1), { index: 1, topPercent: 31, label: 'LAYANAN' });
  assert.deepEqual(getNovaRailState(2), { index: 2, topPercent: 62, label: 'ULASAN' });
  assert.equal(NOVA_PROMPT_LIST.length, 4);
  assert.equal(NOVA_CAROUSEL_TABS.length, 10);
  assert.equal(NOVA_EDITORIAL_REVIEWS.length, 3);
});
