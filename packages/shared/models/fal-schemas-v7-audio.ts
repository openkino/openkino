/** Dereferenced input schemas from GET-only fal OpenAPI snapshots, 2026-10-29. */
export const falV7AudioSchemas:Record<string,unknown> = {
  "fal-ai/elevenlabs/speech-to-text/scribe-v2": {"type":"object","properties":{"audio_url":{"type":"string","minLength":1},"language_code":{"anyOf":[{"type":"string"},{"type":"null"}]},"diarize":{"type":"boolean"},"tag_audio_events":{"type":"boolean"}},"required":["audio_url"],"additionalProperties":false},
  "google/gemini-3.8-flash-tts": {
    "properties": {
      "turns": {
        "examples": [
          null
        ],
        "anyOf": [
          {
            "minItems": 1,
            "type": "array",
            "items": {
              "properties": {
                "text": {
                  "type": "string",
                  "title": "Text",
                  "minLength": 1,
                  "description": "Verbatim transcript for this turn."
                },
                "style_instructions": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ],
                  "title": "Style Instructions",
                  "description": "Optional delivery style for this turn."
                },
                "speaker_id": {
                  "type": "string",
                  "title": "Speaker ID",
                  "minLength": 1,
                  "description": "Alias of a configured speaker."
                }
              },
              "additionalProperties": false,
              "title": "SpeechTurn",
              "type": "object",
              "required": [
                "speaker_id",
                "text"
              ],
              "x-fal-order-properties": [
                "speaker_id",
                "text",
                "style_instructions"
              ]
            }
          },
          {
            "type": "null"
          }
        ],
        "title": "Turns",
        "description": "Ordered dialogue turns, each identifying a configured speaker."
      },
      "voice": {
        "type": "string",
        "default": "Kore",
        "title": "Voice",
        "enum": [
          "Achernar",
          "Achird",
          "Algenib",
          "Algieba",
          "Alnilam",
          "Aoede",
          "Autonoe",
          "Callirrhoe",
          "Charon",
          "Despina",
          "Enceladus",
          "Erinome",
          "Fenrir",
          "Gacrux",
          "Iapetus",
          "Kore",
          "Laomedeia",
          "Leda",
          "Orus",
          "Pulcherrima",
          "Puck",
          "Rasalgethi",
          "Sadachbia",
          "Sadaltager",
          "Schedar",
          "Sulafat",
          "Umbriel",
          "Vindemiatrix",
          "Zephyr",
          "Zubenelgenubi"
        ],
        "description": "Prebuilt voice for single-speaker speech."
      },
      "enable_safety_checker": {
        "type": "boolean",
        "default": true,
        "title": "Enable Safety Checker",
        "description": "Authorized callers may set false to request relaxed screening."
      },
      "prompt": {
        "examples": [
          "Have a wonderful day!"
        ],
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Prompt",
        "description": "Verbatim text for single-speaker speech. Put delivery directions in style_instructions; inline vocal events may use <laugh> or <sigh>. For dialogue, omit prompt and provide speakers and turns instead. The provider limits the complete input to 8,192 tokens."
      },
      "style_instructions": {
        "examples": [
          "cheerful and friendly"
        ],
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Style Instructions",
        "description": "Delivery style, separate from the spoken transcript. Applies to all turns unless overridden."
      },
      "speakers": {
        "examples": [
          null
        ],
        "anyOf": [
          {
            "minItems": 2,
            "type": "array",
            "items": {
              "properties": {
                "voice": {
                  "type": "string",
                  "title": "Voice",
                  "enum": [
                    "Achernar",
                    "Achird",
                    "Algenib",
                    "Algieba",
                    "Alnilam",
                    "Aoede",
                    "Autonoe",
                    "Callirrhoe",
                    "Charon",
                    "Despina",
                    "Enceladus",
                    "Erinome",
                    "Fenrir",
                    "Gacrux",
                    "Iapetus",
                    "Kore",
                    "Laomedeia",
                    "Leda",
                    "Orus",
                    "Pulcherrima",
                    "Puck",
                    "Rasalgethi",
                    "Sadachbia",
                    "Sadaltager",
                    "Schedar",
                    "Sulafat",
                    "Umbriel",
                    "Vindemiatrix",
                    "Zephyr",
                    "Zubenelgenubi"
                  ],
                  "description": "Prebuilt voice for this speaker."
                },
                "speaker_id": {
                  "type": "string",
                  "title": "Speaker ID",
                  "minLength": 1,
                  "description": "Speaker alias used in each turn."
                }
              },
              "additionalProperties": false,
              "title": "SpeakerConfig",
              "type": "object",
              "required": [
                "speaker_id",
                "voice"
              ],
              "x-fal-order-properties": [
                "speaker_id",
                "voice"
              ]
            },
            "maxItems": 2
          },
          {
            "type": "null"
          }
        ],
        "title": "Speakers",
        "description": "Exactly two distinct speaker aliases and their prebuilt voices for dialogue."
      }
    },
    "additionalProperties": false,
    "title": "Gemini38TTSInput",
    "type": "object",
    "x-fal-order-properties": [
      "prompt",
      "style_instructions",
      "voice",
      "speakers",
      "turns",
      "enable_safety_checker"
    ]
  },
  "sonilo/v1.1/video-to-video-music": {
    "x-fal-order-properties": [
      "video_url",
      "keep_speech_vocal",
      "num_samples",
      "prompt",
      "prompt_influence",
      "start_offset",
      "duration"
    ],
    "type": "object",
    "properties": {
      "prompt_influence": {
        "maximum": 1,
        "type": "number",
        "minimum": 0,
        "description": "Turn it up to match the text prompt",
        "default": 0.5,
        "title": "Prompt Influence"
      },
      "prompt": {
        "description": "Optional text prompt steering the musical style. If omitted, a prompt is generated automatically from the video.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Prompt"
      },
      "video_url": {
        "type": "string",
        "description": "Public http(s) URL of the source video to score.",
        "examples": [
          "https://v3b.fal.media/files/b/0a9ddd00/2QssaYyFxstvVlmIraSns_Sonilo_Demo_Original_1.mp4"
        ],
        "title": "Video Url"
      },
      "num_samples": {
        "maximum": 3,
        "type": "integer",
        "description": "How many distinct scored videos to generate.",
        "default": 1,
        "minimum": 1,
        "title": "Num Samples"
      },
      "keep_speech_vocal": {
        "type": "boolean",
        "description": "Keep the original video's speech/vocals. When on, the source audio is separated (music source separation), and only the isolated vocals are blended over the generated music with automatic ducking (the music dips under speech). When off (default), the original soundtrack is dropped and the video carries only the generated music.",
        "default": false,
        "title": "Keep Speech Vocal"
      },
      "start_offset": {
        "description": "Optional. Start scoring from this offset (seconds) into the video. Requires Start Offset + Duration <= Video Duration.",
        "anyOf": [
          {
            "maximum": 600,
            "type": "number",
            "minimum": 0
          },
          {
            "type": "null"
          }
        ],
        "title": "Start Offset"
      },
      "duration": {
        "description": "Optional. Length (seconds) of the video segment to score. When set, scores a segment of this length starting at Start Offset (or from the beginning if Start Offset is unset). Defaults (None) to the rest of the video.",
        "anyOf": [
          {
            "maximum": 600,
            "type": "number",
            "minimum": 1
          },
          {
            "type": "null"
          }
        ],
        "title": "Duration"
      }
    },
    "required": [
      "video_url"
    ],
    "title": "VideoToVideoInput"
  },
  "fal-ai/elevenlabs/audio-isolation": {
    "properties": {
      "audio_url": {
        "title": "Audio Url",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "examples": [
          "https://v3.fal.media/files/zebra/zJL_oRY8h5RWwjoK1w7tx_output.mp3"
        ],
        "description": "URL of the audio file to isolate voice from"
      },
      "video_url": {
        "title": "Video Url",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Video file to use for audio isolation. Either `audio_url` or `video_url` must be provided."
      }
    },
    "title": "AudioIsolationRequest",
    "type": "object",
    "x-fal-order-properties": [
      "audio_url",
      "video_url"
    ]
  },
  "fal-ai/stable-audio-3/medium/text-to-audio": {
    "title": "TextToAudioMediumInput",
    "type": "object",
    "required": [
      "prompt"
    ],
    "properties": {
      "negative_prompt": {
        "title": "Negative Prompt",
        "description": "Text description of qualities to avoid in the output.",
        "type": "string",
        "default": ""
      },
      "sync_mode": {
        "title": "Sync Mode",
        "description": "If True, the audio is returned inline as a data URI and the result is not saved to the request history.",
        "type": "boolean",
        "default": false
      },
      "bitrate": {
        "title": "Bitrate",
        "description": "Audio bitrate for compressed output formats (e.g., mp3, aac, opus). Format e.g. '192k' or '320k'. Ignored for lossless formats (wav, flac).",
        "type": "string",
        "default": "192k"
      },
      "seed": {
        "title": "Seed",
        "description": "Random seed for reproducible outputs. Omit for a random seed.",
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "guidance_scale": {
        "title": "Guidance Scale",
        "description": "Classifier-free guidance scale. Higher values follow the prompt more strictly. Only effective on base (non-distilled) checkpoints.",
        "type": "number",
        "minimum": 0,
        "maximum": 25,
        "default": 1
      },
      "output_format": {
        "title": "Output Format",
        "description": "Container format for the generated audio output.",
        "type": "string",
        "enum": [
          "mp3",
          "wav",
          "flac",
          "ogg",
          "opus",
          "m4a",
          "aac"
        ],
        "default": "mp3"
      },
      "enable_prompt_expansion": {
        "title": "Enable Prompt Expansion",
        "description": "If True, the prompt will be expanded using an LLM for more detailed and higher quality results.",
        "type": "boolean",
        "default": false
      },
      "duration": {
        "title": "Duration",
        "description": "Duration of the generated audio in seconds. The medium model supports up to 380 seconds (~6m20s).",
        "type": "number",
        "minimum": 1,
        "maximum": 380,
        "default": 30
      },
      "num_inference_steps": {
        "title": "Num Inference Steps",
        "description": "Number of sampling steps. Post-trained (distilled) checkpoints look good with the default 8 and gain little from going higher.",
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 8
      },
      "prompt": {
        "title": "Prompt",
        "description": "Text description of the audio to generate.",
        "type": "string",
        "examples": [
          "An anthemic Pop Rock instrumental that fills your head with nostalgic thoughtfulness"
        ]
      },
      "enable_safety_checker": {
        "title": "Enable Safety Checker",
        "description": "Enable NSFW content safety checking.",
        "type": "boolean",
        "default": true
      }
    },
    "x-fal-order-properties": [
      "negative_prompt",
      "duration",
      "num_inference_steps",
      "guidance_scale",
      "seed",
      "enable_prompt_expansion",
      "enable_safety_checker",
      "sync_mode",
      "output_format",
      "bitrate",
      "prompt"
    ]
  },
  "fal-ai/minimax/voice-clone": {
    "type": "object",
    "properties": {
      "need_volume_normalization": {
        "type": "boolean",
        "description": "Enable volume normalization for the cloned voice",
        "title": "Need Volume Normalization",
        "default": false
      },
      "noise_reduction": {
        "type": "boolean",
        "description": "Enable noise reduction for the cloned voice",
        "title": "Noise Reduction",
        "default": false
      },
      "model": {
        "type": "string",
        "description": "TTS model to use for preview. Options: speech-02-hd, speech-02-turbo, speech-01-hd, speech-01-turbo",
        "examples": [
          "speech-02-hd",
          "speech-02-turbo",
          "speech-01-hd",
          "speech-01-turbo"
        ],
        "enum": [
          "speech-02-hd",
          "speech-02-turbo",
          "speech-01-hd",
          "speech-01-turbo"
        ],
        "default": "speech-02-hd",
        "title": "Model"
      },
      "audio_url": {
        "type": "string",
        "description": "\n            URL of the input audio file for voice cloning. Should be at least 10 seconds\n            long. To retain the voice permanently, use it with a TTS (text-to-speech)\n            endpoint at least once within 7 days. Otherwise, it will be\n            automatically deleted.\n        ",
        "examples": [
          "https://storage.googleapis.com/falserverless/model_tests/zonos/demo_voice_zonos.wav"
        ],
        "title": "Audio Url"
      },
      "accuracy": {
        "description": "Text validation accuracy threshold (0-1)",
        "title": "Accuracy",
        "anyOf": [
          {
            "type": "number",
            "minimum": 0,
            "maximum": 1
          },
          {
            "type": "null"
          }
        ]
      },
      "text": {
        "description": "Text to generate a TTS preview with the cloned voice (optional)",
        "examples": [
          "Hello, this is a preview of your cloned voice! I hope you like it!"
        ],
        "anyOf": [
          {
            "type": "string",
            "maxLength": 1000
          },
          {
            "type": "null"
          }
        ],
        "default": "Hello, this is a preview of your cloned voice! I hope you like it!",
        "title": "Text"
      },
      "enable_safety_checker": {
        "type": "boolean",
        "description": "Authorized callers may set false to request relaxed screening.",
        "title": "Enable Safety Checker",
        "default": true
      }
    },
    "required": [
      "audio_url"
    ],
    "x-fal-order-properties": [
      "enable_safety_checker",
      "audio_url",
      "noise_reduction",
      "need_volume_normalization",
      "accuracy",
      "text",
      "model"
    ],
    "title": "VoiceCloneRequest"
  },
  "fal-ai/elevenlabs/text-to-dialogue/eleven-v3": {
    "properties": {
      "inputs": {
        "examples": [
          [
            {
              "text": "[applause] Thank you all for coming tonight! Today we have a very special guest with us.",
              "voice": "Aria"
            },
            {
              "text": "[gulps] ... [strong canadian accent] [excited] Hello everyone! Thank you all for having me tonight on this special day.",
              "voice": "Charlotte"
            }
          ]
        ],
        "description": "A list of dialogue inputs, each containing text and a voice ID which will be converted into speech.",
        "items": {
          "properties": {
            "text": {
              "description": "The dialogue text",
              "type": "string",
              "title": "Text"
            },
            "voice": {
              "title": "Voice",
              "examples": [
                "Aria",
                "Roger",
                "Sarah",
                "Laura",
                "Charlie",
                "George",
                "Callum",
                "River",
                "Liam",
                "Charlotte",
                "Alice",
                "Matilda",
                "Will",
                "Jessica",
                "Eric",
                "Chris",
                "Brian",
                "Daniel",
                "Lily",
                "Bill"
              ],
              "description": "The name or the ID of the voice to be used for the generation.",
              "type": "string"
            }
          },
          "title": "DialogueBlock",
          "required": [
            "text",
            "voice"
          ],
          "type": "object",
          "x-fal-order-properties": [
            "text",
            "voice"
          ]
        },
        "type": "array",
        "title": "Inputs"
      },
      "language_code": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Language code (ISO 639-1) used to enforce a language for the model. An error will be returned if language code is not supported by the model.",
        "title": "Language Code"
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ],
        "description": "Random seed for reproducibility.",
        "title": "Seed"
      },
      "stability": {
        "anyOf": [
          {
            "maximum": 1,
            "minimum": 0,
            "type": "number"
          },
          {
            "type": "null"
          }
        ],
        "description": "Determines how stable the voice is and the randomness between each generation. Lower values introduce broader emotional range for the voice. Higher values can result in a monotonous voice with limited emotion. Must be one of 0.0, 0.5, 1.0, else it will be rounded to the nearest value.",
        "title": "Stability"
      },
      "use_speaker_boost": {
        "anyOf": [
          {
            "type": "boolean"
          },
          {
            "type": "null"
          }
        ],
        "description": "This setting boosts the similarity to the original speaker. Using this setting requires a slightly higher computational load, which in turn increases latency.",
        "title": "Use Speaker Boost"
      },
      "pronunciation_dictionary_locators": {
        "title": "Pronunciation Dictionary Locators",
        "items": {
          "properties": {
            "version_id": {
              "anyOf": [
                {
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ],
              "description": "The ID of the version of the pronunciation dictionary. If not provided, the latest version will be used.",
              "title": "Version Id"
            },
            "pronunciation_dictionary_id": {
              "anyOf": [
                {
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ],
              "description": "The ID of the pronunciation dictionary.",
              "title": "Pronunciation Dictionary Id"
            }
          },
          "title": "PronunciationDictionaryLocator",
          "type": "object",
          "x-fal-order-properties": [
            "pronunciation_dictionary_id",
            "version_id"
          ]
        },
        "description": "A list of pronunciation dictionary locators (id, version_id) to be applied to the text. They will be applied in order. You may have up to 3 locators per request",
        "type": "array",
        "default": []
      }
    },
    "title": "TextToDialogueRequest",
    "required": [
      "inputs"
    ],
    "type": "object",
    "x-fal-order-properties": [
      "inputs",
      "stability",
      "use_speaker_boost",
      "pronunciation_dictionary_locators",
      "seed",
      "language_code"
    ]
  }
};
