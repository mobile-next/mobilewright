import { test, expect } from '@playwright/test';
import { toMobilecliLaunchParams } from './launch.js';

test('iOS args become -key value process arguments', () => {
  const params = toMobilecliLaunchParams('ios', { args: { featureX: 'on', apiBaseUrl: 'https://staging.example.com' } });
  expect(params).toEqual({ args: ['-featureX', 'on', '-apiBaseUrl', 'https://staging.example.com'] });
});

test('Android args become key=value pairs, which mobilecli sends as string intent extras', () => {
  const params = toMobilecliLaunchParams('android', { args: { featureX: 'on', query: 'a=b' } });
  expect(params).toEqual({ args: ['featureX=on', 'query=a=b'] });
});

test('iOS env is passed as is', () => {
  const params = toMobilecliLaunchParams('ios', { env: { LOG_LEVEL: 'debug' } });
  expect(params).toEqual({ env: { LOG_LEVEL: 'debug' } });
});

test('Android ignores env, so one config can carry it for iOS', () => {
  const params = toMobilecliLaunchParams('android', { args: { featureX: 'on' }, env: { LOG_LEVEL: 'debug' } });
  expect(params).toEqual({ args: ['featureX=on'] });
});

test('nothing is sent when there are no args and no env', () => {
  expect(toMobilecliLaunchParams('ios')).toEqual({});
  expect(toMobilecliLaunchParams('ios', { args: {}, env: {} })).toEqual({});
  expect(toMobilecliLaunchParams('android', { args: {}, env: {} })).toEqual({});
});

test('an args key that is empty or contains "=" is rejected on both platforms', () => {
  expect(() => toMobilecliLaunchParams('ios', { args: { '': 'on' } })).toThrow('invalid args key ""');
  expect(() => toMobilecliLaunchParams('android', { args: { 'feature=X': 'on' } })).toThrow('invalid args key "feature=X"');
});

test('an args value that is not a string is rejected, as a JavaScript caller can pass one', () => {
  const argsFromJavaScript: Record<string, string> = JSON.parse('{"retries": 3}');
  expect(() => toMobilecliLaunchParams('ios', { args: argsFromJavaScript })).toThrow('args["retries"] must be a string');
});

test('an env value that is not a string is rejected, as a JavaScript caller can pass one', () => {
  const envFromJavaScript: Record<string, string> = JSON.parse('{"RETRIES": 3}');
  expect(() => toMobilecliLaunchParams('ios', { env: envFromJavaScript })).toThrow('env["RETRIES"] must be a string');
});
