/** Préchargé par relais.test.js (node -r) : remplace @google/genai, aucun accès à Google. */
'use strict';
const Module = require('module');
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request !== '@google/genai') return load.call(this, request, ...rest);
  return {
    Modality: { TEXT: 'TEXT' },
    GoogleGenAI: class {
      constructor() {
        this.live = {
          connect: async ({ callbacks }) => {
            process.stdout.write('GEMINI_CONNECT\n');
            return {
              sendRealtimeInput: () => callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Bonjour du relais' } } }),
              close: () => process.stdout.write('GEMINI_CLOSE\n')
            };
          }
        };
      }
    }
  };
};
