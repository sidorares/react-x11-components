// A registered custom property between two values: interpolated as the
// type its syntax names, a list item by item, and added as it, where an
// unregistered one goes over half-way (CSS Properties and Values 1, 2.6).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addRegistered,
  mixRegistered,
  mixesRegistered,
} from '../../src/html/css/registered-mix.js';

test('a registered property of a type that interpolates runs as that type', () => {
  assert.equal(mixRegistered('<length>', '100px', '200px', 0.5), '150px');
  assert.equal(mixRegistered('<number>', '0', '1', 0.25), '0.25');
  assert.equal(mixRegistered('<integer>', '0', '3', 0.5), '2');
  assert.equal(mixRegistered('<angle>', '0deg', '0.5turn', 0.5), '90deg');
  assert.equal(mixRegistered('<time>', '100ms', '1s', 0.5), '0.55s');
  assert.equal(
    mixRegistered('<length-percentage>', '100px', '100%', 0.5),
    'calc(50% + 50px)',
  );
  assert.equal(
    mixRegistered('<color>', 'rgb(100, 100, 100)', 'rgb(200, 200, 200)', 0.5),
    'rgb(150, 150, 150)',
  );
  // a list item by item, and one of another length not at all
  assert.equal(
    mixRegistered('<length>#', '0px, 10px', '10px, 20px', 0.5),
    '5px, 15px',
  );
  assert.equal(mixRegistered('<length>+', '0px', '10px 20px', 0.5), null);
  // a syntax that does not interpolate
  assert.equal(mixesRegistered('*'), false);
  assert.equal(mixesRegistered('<custom-ident>'), false);
  // a combination runs as the type both ends are of, and goes over where
  // they are of none (CSS Properties and Values 1, 2.6)
  assert.equal(mixesRegistered('<length> | auto'), true);
  assert.equal(mixRegistered('<length> | auto', '0px', '10px', 0.5), '5px');
  assert.equal(mixRegistered('<length> | auto', 'auto', '10px', 0.5), null);
  assert.equal(
    mixRegistered('<number>+ | <transform-list>', '100', '200', 0.5),
    '150',
  );
});

test('a registered property adds as its type', () => {
  assert.equal(addRegistered('<length>', '100px', '50px'), '150px');
  assert.equal(
    addRegistered('<color>', 'rgb(100, 100, 100)', 'rgb(50, 50, 50)'),
    'rgb(150, 150, 150)',
  );
  assert.equal(addRegistered('<number>+', '1 2', '3 4'), '4 6');
});

test('a registered transform runs function by function where the two are alike, and as their matrices where they are not', () => {
  assert.equal(
    mixRegistered(
      '<transform-list>',
      'translateX(100px) scale(2)',
      'translateX(200px) scale(4)',
      0.5,
    ),
    'translateX(150px) scale(3)',
  );
  assert.equal(
    mixRegistered(
      '<transform-function>',
      'rotate(0deg)',
      'rotate(1turn)',
      0.25,
    ),
    'rotate(90deg)',
  );
  assert.equal(
    mixRegistered('<transform-function>', 'translateZ(100px)', 'scale(4)', 0.5),
    'matrix3d(2.5, 0, 0, 0, 0, 2.5, 0, 0, 0, 0, 1, 0, 0, 0, 50, 1)',
  );
  assert.equal(
    mixRegistered(
      '<transform-function>#',
      'translateX(100px), scale(2)',
      'translateX(200px), scale(4)',
      0.5,
    ),
    'translateX(150px), scale(3)',
  );
  // a list adds as the two one after the other, and accumulates as a sum,
  // a scale's factors less one
  assert.equal(
    addRegistered('<transform-list>', 'translateX(100px)', 'scale(2)'),
    'translateX(100px) scale(2)',
  );
  assert.equal(
    addRegistered(
      '<transform-list>',
      'translateX(50px) scale(3)',
      'translateX(100px) scale(4)',
      true,
    ),
    'translateX(150px) scale(6)',
  );
  assert.equal(
    addRegistered(
      '<transform-function>',
      'translateX(100px)',
      'translateX(250px)',
    ),
    'translateX(350px)',
  );
});

test('a list of colours splits at its commas and not at those in a colour, and transform lists of two lengths run function by function', () => {
  // WPT's custom-property-animation-color-comma-list: `rgb(100, 100, 100)`
  // was three items
  assert.equal(
    mixRegistered(
      '<color>#',
      'rgb(100, 100, 100), rgb(150, 150, 150)',
      'rgb(200, 200, 200), rgb(250, 250, 250)',
      0.5,
    ),
    'rgb(150, 150, 150), rgb(200, 200, 200)',
  );
  // the shorter list goes on in identities of what the longer has there
  // (CSS Transforms 1, 9), where as matrices it was one scale
  assert.equal(
    mixRegistered(
      '<transform-list>',
      'translateX(100px) scale(2)',
      'translateX(100px) scale(2) translateX(300px) scale(3)',
      0.5,
    ),
    'translateX(100px) scale(2) translateX(150px) scale(2)',
  );
});
