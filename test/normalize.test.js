import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeForTTS, yearToWords, numberToWords } from '../src/normalize.js';

test('tech terms found in the voice test', () => {
  assert.equal(normalizeForTTS('2FA on गर्दा OTP code आउँछ।'), 'Two FA on गर्दा ओटीपी code आउँछ।');
  assert.equal(normalizeForTTS('Wi-Fi, Bluetooth र 5G बीच के फरक छ?'), 'Wi-Fi, Bluetooth र Five G बीच के फरक छ?');
  assert.equal(normalizeForTTS('Samsung ले 2028 सम्म'), 'Samsung ले Twenty twenty-eight सम्म');
});

test('unknown digit+letter tokens', () => {
  assert.equal(normalizeForTTS('4K video र 3D'), 'Four K video र Three D');
});

test('product names read the number in English', () => {
  assert.equal(normalizeForTTS('iPhone 16 र Wi-Fi 6'), 'iPhone sixteen र Wi-Fi six');
});

test('quantities are said in Nepali words', () => {
  const s = 'गाडी 50 km/h मा, आज 8 km/h मात्र। 1,000 subscribers, 30 seconds।';
  assert.equal(normalizeForTTS(s), 'गाडी पचास km/h मा, आज आठ km/h मात्र। एक हजार subscribers, तीस seconds।');
});

test('Nepali numerals are untouched', () => {
  const s = '१,००० subscribers भएको creator';
  assert.equal(normalizeForTTS(s), s);
});

test('escape keeps a year-like number as a number', () => {
  assert.equal(normalizeForTTS('{{n:2028}} जना'), '2028 जना');
});

test('year words', () => {
  assert.equal(yearToWords(2028), 'twenty twenty-eight');
  assert.equal(yearToWords(2005), 'two thousand five');
  assert.equal(yearToWords(1995), 'nineteen ninety-five');
  assert.equal(yearToWords(2030), 'twenty thirty');
  assert.equal(yearToWords(1905), 'nineteen oh five');
  assert.equal(numberToWords(16), 'sixteen');
});

test('exclamation marks become calm full stops for the voice', () => {
  assert.equal(normalizeForTTS('अनि expire! ठीक छ?!', {}), 'अनि expire। ठीक छ?');
});

test('numbers with units are said in English, units as letters', () => {
  assert.equal(normalizeForTTS('कुनै pack मा 1 GB पछि speed 1 Mbps मा झर्छ, कुनैमा 256 Kbps सम्म।'),
    'कुनै pack मा one जीबी पछि speed one एमबीपीएस मा झर्छ, कुनैमा two fifty-six केबीपीएस सम्म।');
  assert.equal(normalizeForTTS('1.5GB र 105 MB, 5000 mAh'), 'one point five जीबी र one oh five एमबी, five thousand एमएएच');
});
