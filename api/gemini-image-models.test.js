const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_FALLBACK_IMAGE_MODEL,
  DEFAULT_IMAGE_MODEL,
  generateImageWithFallback,
  getConfiguredImageModels
} = require('./gemini-image-models');

function withImageModelEnv(values, callback) {
  const names = ['GEMINI_IMAGE_MODEL', 'GEMINI_FALLBACK_IMAGE_MODEL'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(values, name)) {
      process.env[name] = values[name];
    } else {
      delete process.env[name];
    }
  }

  return Promise.resolve()
    .then(callback)
    .finally(() => {
      for (const name of names) {
        if (previous[name] === undefined) delete process.env[name];
        else process.env[name] = previous[name];
      }
    });
}

function createLogger() {
  return {
    info() {},
    warn() {},
    error() {}
  };
}

test('uses supported image models by default and allows environment overrides', () => {
  assert.deepEqual(getConfiguredImageModels({}), [DEFAULT_IMAGE_MODEL, DEFAULT_FALLBACK_IMAGE_MODEL]);
  assert.deepEqual(getConfiguredImageModels({
    GEMINI_IMAGE_MODEL: ' custom-primary ',
    GEMINI_FALLBACK_IMAGE_MODEL: 'custom-fallback'
  }), ['custom-primary', 'custom-fallback']);
});

test('retries quota failures with the configured fallback model', async () => {
  await withImageModelEnv({
    GEMINI_IMAGE_MODEL: 'primary-image-model',
    GEMINI_FALLBACK_IMAGE_MODEL: 'fallback-image-model'
  }, async () => {
    const calls = [];
    const ai = {
      models: {
        async generateContent(request) {
          calls.push(request.model);
          if (calls.length === 1) {
            const error = new Error('quota exceeded');
            error.status = 429;
            throw error;
          }
          return { candidates: [] };
        }
      }
    };

    const result = await generateImageWithFallback(ai, { contents: [] }, 'test', createLogger());
    assert.deepEqual(calls, ['primary-image-model', 'fallback-image-model']);
    assert.deepEqual(result, { candidates: [] });
  });
});

test('retries when the primary image model is unavailable', async () => {
  await withImageModelEnv({
    GEMINI_IMAGE_MODEL: 'primary-image-model',
    GEMINI_FALLBACK_IMAGE_MODEL: 'fallback-image-model'
  }, async () => {
    const calls = [];
    const ai = {
      models: {
        async generateContent(request) {
          calls.push(request.model);
          if (calls.length === 1) {
            const error = new Error('Model primary-image-model is not available.');
            error.status = 400;
            throw error;
          }
          return { candidates: ['fallback-image'] };
        }
      }
    };

    const result = await generateImageWithFallback(ai, { contents: [] }, 'test', createLogger());
    assert.deepEqual(calls, ['primary-image-model', 'fallback-image-model']);
    assert.deepEqual(result, { candidates: ['fallback-image'] });
  });
});

test('does not retry non-quota authentication failures', async () => {
  await withImageModelEnv({
    GEMINI_IMAGE_MODEL: 'primary-image-model',
    GEMINI_FALLBACK_IMAGE_MODEL: 'fallback-image-model'
  }, async () => {
    const calls = [];
    const ai = {
      models: {
        async generateContent(request) {
          calls.push(request.model);
          const error = new Error('invalid API key');
          error.status = 401;
          throw error;
        }
      }
    };

    await assert.rejects(
      generateImageWithFallback(ai, { contents: [] }, 'test', createLogger()),
      /invalid API key/
    );
    assert.deepEqual(calls, ['primary-image-model']);
  });
});
