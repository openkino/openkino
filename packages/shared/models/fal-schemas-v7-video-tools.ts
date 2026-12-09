/** Dereferenced first-party OpenAPI input snapshots; see docs/evidence/fal-models-20261029/video-tools. */
export const falV7VideoToolsSchemas: Record<string,unknown> = {
  "bria/video/background-removal/v3": {
    "properties": {
      "auto_zoom": {
        "default": false,
        "title": "Auto Zoom",
        "type": "boolean",
        "description": "If true, crop the output to the smallest rectangle the subject stays inside for the whole video."
      },
      "preserve_audio": {
        "default": true,
        "title": "Preserve Audio",
        "type": "boolean",
        "description": "If true, audio will be preserved in the output video."
      },
      "video_url": {
        "title": "Video Url",
        "examples": [
          "https://bria-datasets.s3.us-east-1.amazonaws.com/rmbg_tests/videos/video.mp4"
        ],
        "type": "string",
        "description": "Input video to remove background from."
      },
      "background_color": {
        "default": "Black",
        "title": "Background Color",
        "type": "string",
        "description": "Background color. Options: Transparent, Black, White, Gray, Red, Green, Blue, Yellow, Cyan, Magenta, Orange.",
        "enum": [
          "Transparent",
          "Black",
          "White",
          "Gray",
          "Red",
          "Green",
          "Blue",
          "Yellow",
          "Cyan",
          "Magenta",
          "Orange"
        ]
      },
      "output_container_and_codec": {
        "default": "webm_vp9",
        "title": "Output Container And Codec",
        "type": "string",
        "description": "Output container and codec. Options: mp4_h265, mp4_h264, webm_vp9, mov_h265, mov_proresks, mkv_h265, mkv_h264, mkv_vp9, gif.",
        "enum": [
          "mp4_h265",
          "mp4_h264",
          "webm_vp9",
          "mov_h265",
          "mov_proresks",
          "mkv_h265",
          "mkv_h264",
          "mkv_vp9",
          "gif"
        ]
      }
    },
    "title": "InputRemoveBackgroundModel",
    "x-fal-order-properties": [
      "output_container_and_codec",
      "preserve_audio",
      "video_url",
      "background_color",
      "auto_zoom"
    ],
    "type": "object",
    "required": [
      "video_url"
    ]
  },
  "fal-ai/heygen/v2/translate/precision": {
    "type": "object",
    "description": "Base request for video translation without a mode field (mode is determined by the endpoint).",
    "properties": {
      "enable_caption": {
        "type": "boolean",
        "default": false,
        "description": "Generate an SRT caption file alongside the translated video.",
        "title": "Enable Caption"
      },
      "srt_url": {
        "description": "Optional URL of a custom SRT subtitle file.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Srt Url"
      },
      "enable_dynamic_duration": {
        "default": true,
        "anyOf": [
          {
            "type": "boolean"
          },
          {
            "type": "null"
          }
        ],
        "description": "Enable dynamic duration to enhance conversational fluidity between languages with different speaking rates",
        "title": "Enable Dynamic Duration"
      },
      "srt_role": {
        "description": "Whether the custom SRT applies to the source or translated video.",
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "input",
              "output"
            ]
          },
          {
            "type": "null"
          }
        ],
        "title": "Srt Role"
      },
      "translate_audio_only": {
        "default": false,
        "anyOf": [
          {
            "type": "boolean"
          },
          {
            "type": "null"
          }
        ],
        "description": "Translate only the audio, ignore the faces and only translate the voice track",
        "title": "Translate Audio Only"
      },
      "video_url": {
        "type": "string",
        "examples": [
          "https://v3b.fal.media/files/b/0a9004c7/FM7Q5tK2b59x66Bl8HC0Z_vt-lang-en.mp4"
        ],
        "description": "URL of the video to translate. Maximum length is 8 minutes.",
        "title": "Video Url"
      },
      "speaker_num": {
        "description": "Number of speakers in the video",
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ],
        "title": "Speaker Num"
      },
      "brand_glossary_id": {
        "description": "HeyGen brand glossary ID for custom term translations.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Brand Glossary Id"
      },
      "output_language": {
        "type": "string",
        "examples": [
          "Spanish"
        ],
        "description": "The target language to translate the video into",
        "enum": [
          "English",
          "Spanish",
          "French",
          "Hindi",
          "Italian",
          "German",
          "Polish",
          "Portuguese",
          "Chinese",
          "Japanese",
          "Dutch",
          "Turkish",
          "Korean",
          "Danish",
          "Arabic",
          "Romanian",
          "Mandarin",
          "Filipino",
          "Swedish",
          "Indonesian",
          "Ukrainian",
          "Greek",
          "Czech",
          "Bulgarian",
          "Malay",
          "Slovak",
          "Croatian",
          "Tamil",
          "Finnish",
          "Russian",
          "Afrikaans (South Africa)",
          "Albanian (Albania)",
          "Amharic (Ethiopia)",
          "Arabic (Algeria)",
          "Arabic (Bahrain)",
          "Arabic (Egypt)",
          "Arabic (Iraq)",
          "Arabic (Jordan)",
          "Arabic (Kuwait)",
          "Arabic (Lebanon)",
          "Arabic (Libya)",
          "Arabic (Morocco)",
          "Arabic (Oman)",
          "Arabic (Qatar)",
          "Arabic (Saudi Arabia)",
          "Arabic (Syria)",
          "Arabic (Tunisia)",
          "Arabic (United Arab Emirates)",
          "Arabic (Yemen)",
          "Armenian (Armenia)",
          "Azerbaijani (Latin, Azerbaijan)",
          "Bangla (Bangladesh)",
          "Basque",
          "Bengali (India)",
          "Bosnian (Bosnia and Herzegovina)",
          "Bulgarian (Bulgaria)",
          "Burmese (Myanmar)",
          "Catalan",
          "Chinese (Cantonese, Traditional)",
          "Chinese (Jilu Mandarin, Simplified)",
          "Chinese (Mandarin, Simplified)",
          "Chinese (Northeastern Mandarin, Simplified)",
          "Chinese (Southwestern Mandarin, Simplified)",
          "Chinese (Taiwanese Mandarin, Traditional)",
          "Chinese (Wu, Simplified)",
          "Chinese (Zhongyuan Mandarin Henan, Simplified)",
          "Chinese (Zhongyuan Mandarin Shaanxi, Simplified)",
          "Croatian (Croatia)",
          "Czech (Czechia)",
          "Danish (Denmark)",
          "Dutch (Belgium)",
          "Dutch (Netherlands)",
          "English (Australia)",
          "English (Canada)",
          "English (Hong Kong SAR)",
          "English (India)",
          "English (Ireland)",
          "English (Kenya)",
          "English (New Zealand)",
          "English (Nigeria)",
          "English (Philippines)",
          "English (Singapore)",
          "English (South Africa)",
          "English (Tanzania)",
          "English (UK)",
          "English (United States)",
          "Estonian (Estonia)",
          "Filipino (Philippines)",
          "Finnish (Finland)",
          "French (Belgium)",
          "French (Canada)",
          "French (France)",
          "French (Switzerland)",
          "Galician",
          "Georgian (Georgia)",
          "German (Austria)",
          "German (Germany)",
          "German (Switzerland)",
          "Greek (Greece)",
          "Gujarati (India)",
          "Hebrew (Israel)",
          "Hindi (India)",
          "Hungarian (Hungary)",
          "Icelandic (Iceland)",
          "Indonesian (Indonesia)",
          "Irish (Ireland)",
          "Italian (Italy)",
          "Japanese (Japan)",
          "Javanese (Latin, Indonesia)",
          "Kannada (India)",
          "Kazakh (Kazakhstan)",
          "Khmer (Cambodia)",
          "Korean (Korea)",
          "Lao (Laos)",
          "Latvian (Latvia)",
          "Lithuanian (Lithuania)",
          "Macedonian (North Macedonia)",
          "Malay (Malaysia)",
          "Malayalam (India)",
          "Maltese (Malta)",
          "Marathi (India)",
          "Mongolian (Mongolia)",
          "Nepali (Nepal)",
          "Norwegian Bokmål (Norway)",
          "Pashto (Afghanistan)",
          "Persian (Iran)",
          "Polish (Poland)",
          "Portuguese (Brazil)",
          "Portuguese (Portugal)",
          "Romanian (Romania)",
          "Russian (Russia)",
          "Serbian (Latin, Serbia)",
          "Sinhala (Sri Lanka)",
          "Slovak (Slovakia)",
          "Slovenian (Slovenia)",
          "Somali (Somalia)",
          "Spanish (Argentina)",
          "Spanish (Bolivia)",
          "Spanish (Chile)",
          "Spanish (Colombia)",
          "Spanish (Costa Rica)",
          "Spanish (Cuba)",
          "Spanish (Dominican Republic)",
          "Spanish (Ecuador)",
          "Spanish (El Salvador)",
          "Spanish (Equatorial Guinea)",
          "Spanish (Guatemala)",
          "Spanish (Honduras)",
          "Spanish (Mexico)",
          "Spanish (Nicaragua)",
          "Spanish (Panama)",
          "Spanish (Paraguay)",
          "Spanish (Peru)",
          "Spanish (Puerto Rico)",
          "Spanish (Spain)",
          "Spanish (United States)",
          "Spanish (Uruguay)",
          "Spanish (Venezuela)",
          "Sundanese (Indonesia)",
          "Swahili (Kenya)",
          "Swahili (Tanzania)",
          "Swedish (Sweden)",
          "Tamil (India)",
          "Tamil (Malaysia)",
          "Tamil (Singapore)",
          "Tamil (Sri Lanka)",
          "Telugu (India)",
          "Thai (Thailand)",
          "Turkish (Türkiye)",
          "Ukrainian (Ukraine)",
          "Urdu (India)",
          "Urdu (Pakistan)",
          "Uzbek (Latin, Uzbekistan)",
          "Vietnamese (Vietnam)",
          "Welsh (United Kingdom)",
          "Zulu (South Africa)",
          "English - Your Accent",
          "English - American Accent"
        ],
        "title": "Output Language"
      }
    },
    "x-fal-order-properties": [
      "video_url",
      "output_language",
      "translate_audio_only",
      "speaker_num",
      "enable_dynamic_duration",
      "brand_glossary_id",
      "srt_url",
      "srt_role",
      "enable_caption"
    ],
    "title": "TranslateVideoBaseRequest",
    "required": [
      "video_url",
      "output_language"
    ]
  },
  "fal-ai/heygen/v2/translate/speed": {
    "type": "object",
    "description": "Base request for video translation without a mode field (mode is determined by the endpoint).",
    "properties": {
      "enable_caption": {
        "type": "boolean",
        "default": false,
        "description": "Generate an SRT caption file alongside the translated video.",
        "title": "Enable Caption"
      },
      "srt_url": {
        "description": "Optional URL of a custom SRT subtitle file.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Srt Url"
      },
      "enable_dynamic_duration": {
        "default": true,
        "anyOf": [
          {
            "type": "boolean"
          },
          {
            "type": "null"
          }
        ],
        "description": "Enable dynamic duration to enhance conversational fluidity between languages with different speaking rates",
        "title": "Enable Dynamic Duration"
      },
      "srt_role": {
        "description": "Whether the custom SRT applies to the source or translated video.",
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "input",
              "output"
            ]
          },
          {
            "type": "null"
          }
        ],
        "title": "Srt Role"
      },
      "translate_audio_only": {
        "default": false,
        "anyOf": [
          {
            "type": "boolean"
          },
          {
            "type": "null"
          }
        ],
        "description": "Translate only the audio, ignore the faces and only translate the voice track",
        "title": "Translate Audio Only"
      },
      "video_url": {
        "type": "string",
        "examples": [
          "https://v3b.fal.media/files/b/0a9004c7/FM7Q5tK2b59x66Bl8HC0Z_vt-lang-en.mp4"
        ],
        "description": "URL of the video to translate. Maximum length is 8 minutes.",
        "title": "Video Url"
      },
      "speaker_num": {
        "description": "Number of speakers in the video",
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ],
        "title": "Speaker Num"
      },
      "brand_glossary_id": {
        "description": "HeyGen brand glossary ID for custom term translations.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Brand Glossary Id"
      },
      "output_language": {
        "type": "string",
        "examples": [
          "Spanish"
        ],
        "description": "The target language to translate the video into",
        "enum": [
          "English",
          "Spanish",
          "French",
          "Hindi",
          "Italian",
          "German",
          "Polish",
          "Portuguese",
          "Chinese",
          "Japanese",
          "Dutch",
          "Turkish",
          "Korean",
          "Danish",
          "Arabic",
          "Romanian",
          "Mandarin",
          "Filipino",
          "Swedish",
          "Indonesian",
          "Ukrainian",
          "Greek",
          "Czech",
          "Bulgarian",
          "Malay",
          "Slovak",
          "Croatian",
          "Tamil",
          "Finnish",
          "Russian",
          "Afrikaans (South Africa)",
          "Albanian (Albania)",
          "Amharic (Ethiopia)",
          "Arabic (Algeria)",
          "Arabic (Bahrain)",
          "Arabic (Egypt)",
          "Arabic (Iraq)",
          "Arabic (Jordan)",
          "Arabic (Kuwait)",
          "Arabic (Lebanon)",
          "Arabic (Libya)",
          "Arabic (Morocco)",
          "Arabic (Oman)",
          "Arabic (Qatar)",
          "Arabic (Saudi Arabia)",
          "Arabic (Syria)",
          "Arabic (Tunisia)",
          "Arabic (United Arab Emirates)",
          "Arabic (Yemen)",
          "Armenian (Armenia)",
          "Azerbaijani (Latin, Azerbaijan)",
          "Bangla (Bangladesh)",
          "Basque",
          "Bengali (India)",
          "Bosnian (Bosnia and Herzegovina)",
          "Bulgarian (Bulgaria)",
          "Burmese (Myanmar)",
          "Catalan",
          "Chinese (Cantonese, Traditional)",
          "Chinese (Jilu Mandarin, Simplified)",
          "Chinese (Mandarin, Simplified)",
          "Chinese (Northeastern Mandarin, Simplified)",
          "Chinese (Southwestern Mandarin, Simplified)",
          "Chinese (Taiwanese Mandarin, Traditional)",
          "Chinese (Wu, Simplified)",
          "Chinese (Zhongyuan Mandarin Henan, Simplified)",
          "Chinese (Zhongyuan Mandarin Shaanxi, Simplified)",
          "Croatian (Croatia)",
          "Czech (Czechia)",
          "Danish (Denmark)",
          "Dutch (Belgium)",
          "Dutch (Netherlands)",
          "English (Australia)",
          "English (Canada)",
          "English (Hong Kong SAR)",
          "English (India)",
          "English (Ireland)",
          "English (Kenya)",
          "English (New Zealand)",
          "English (Nigeria)",
          "English (Philippines)",
          "English (Singapore)",
          "English (South Africa)",
          "English (Tanzania)",
          "English (UK)",
          "English (United States)",
          "Estonian (Estonia)",
          "Filipino (Philippines)",
          "Finnish (Finland)",
          "French (Belgium)",
          "French (Canada)",
          "French (France)",
          "French (Switzerland)",
          "Galician",
          "Georgian (Georgia)",
          "German (Austria)",
          "German (Germany)",
          "German (Switzerland)",
          "Greek (Greece)",
          "Gujarati (India)",
          "Hebrew (Israel)",
          "Hindi (India)",
          "Hungarian (Hungary)",
          "Icelandic (Iceland)",
          "Indonesian (Indonesia)",
          "Irish (Ireland)",
          "Italian (Italy)",
          "Japanese (Japan)",
          "Javanese (Latin, Indonesia)",
          "Kannada (India)",
          "Kazakh (Kazakhstan)",
          "Khmer (Cambodia)",
          "Korean (Korea)",
          "Lao (Laos)",
          "Latvian (Latvia)",
          "Lithuanian (Lithuania)",
          "Macedonian (North Macedonia)",
          "Malay (Malaysia)",
          "Malayalam (India)",
          "Maltese (Malta)",
          "Marathi (India)",
          "Mongolian (Mongolia)",
          "Nepali (Nepal)",
          "Norwegian Bokmål (Norway)",
          "Pashto (Afghanistan)",
          "Persian (Iran)",
          "Polish (Poland)",
          "Portuguese (Brazil)",
          "Portuguese (Portugal)",
          "Romanian (Romania)",
          "Russian (Russia)",
          "Serbian (Latin, Serbia)",
          "Sinhala (Sri Lanka)",
          "Slovak (Slovakia)",
          "Slovenian (Slovenia)",
          "Somali (Somalia)",
          "Spanish (Argentina)",
          "Spanish (Bolivia)",
          "Spanish (Chile)",
          "Spanish (Colombia)",
          "Spanish (Costa Rica)",
          "Spanish (Cuba)",
          "Spanish (Dominican Republic)",
          "Spanish (Ecuador)",
          "Spanish (El Salvador)",
          "Spanish (Equatorial Guinea)",
          "Spanish (Guatemala)",
          "Spanish (Honduras)",
          "Spanish (Mexico)",
          "Spanish (Nicaragua)",
          "Spanish (Panama)",
          "Spanish (Paraguay)",
          "Spanish (Peru)",
          "Spanish (Puerto Rico)",
          "Spanish (Spain)",
          "Spanish (United States)",
          "Spanish (Uruguay)",
          "Spanish (Venezuela)",
          "Sundanese (Indonesia)",
          "Swahili (Kenya)",
          "Swahili (Tanzania)",
          "Swedish (Sweden)",
          "Tamil (India)",
          "Tamil (Malaysia)",
          "Tamil (Singapore)",
          "Tamil (Sri Lanka)",
          "Telugu (India)",
          "Thai (Thailand)",
          "Turkish (Türkiye)",
          "Ukrainian (Ukraine)",
          "Urdu (India)",
          "Urdu (Pakistan)",
          "Uzbek (Latin, Uzbekistan)",
          "Vietnamese (Vietnam)",
          "Welsh (United Kingdom)",
          "Zulu (South Africa)",
          "English - Your Accent",
          "English - American Accent"
        ],
        "title": "Output Language"
      }
    },
    "x-fal-order-properties": [
      "video_url",
      "output_language",
      "translate_audio_only",
      "speaker_num",
      "enable_dynamic_duration",
      "brand_glossary_id",
      "srt_url",
      "srt_role",
      "enable_caption"
    ],
    "title": "TranslateVideoBaseRequest",
    "required": [
      "video_url",
      "output_language"
    ]
  },
  "fal-ai/heygen/v3/lipsync/precision": {
    "type": "object",
    "description": "Base request for lip-syncing a video (mode is determined by the endpoint).",
    "properties": {
      "enable_dynamic_duration": {
        "type": "boolean",
        "default": true,
        "description": "Allow duration adjustment to match the new audio.",
        "title": "Enable Dynamic Duration"
      },
      "video_url": {
        "type": "string",
        "examples": [
          "https://v3b.fal.media/files/b/0a9004c7/FM7Q5tK2b59x66Bl8HC0Z_vt-lang-en.mp4"
        ],
        "description": "URL of the source video to lip-sync.",
        "title": "Video Url"
      },
      "disable_music_track": {
        "type": "boolean",
        "default": false,
        "description": "Remove background music from the source video.",
        "title": "Disable Music Track"
      },
      "end_time": {
        "description": "End time in seconds for partial lipsync.",
        "anyOf": [
          {
            "type": "number",
            "minimum": 0
          },
          {
            "type": "null"
          }
        ],
        "title": "End Time"
      },
      "enable_caption": {
        "type": "boolean",
        "default": false,
        "description": "Generate captions in the output video.",
        "title": "Enable Caption"
      },
      "audio_url": {
        "type": "string",
        "examples": [
          "https://v3b.fal.media/files/b/example/new_audio.mp3"
        ],
        "description": "URL of the replacement audio file.",
        "title": "Audio Url"
      },
      "start_time": {
        "description": "Start time in seconds for partial lipsync.",
        "anyOf": [
          {
            "type": "number",
            "minimum": 0
          },
          {
            "type": "null"
          }
        ],
        "title": "Start Time"
      },
      "enable_speech_enhancement": {
        "type": "boolean",
        "default": false,
        "description": "Enhance the replacement audio quality.",
        "title": "Enable Speech Enhancement"
      },
      "title": {
        "description": "Optional title for the lipsync job.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Title"
      }
    },
    "x-fal-order-properties": [
      "video_url",
      "audio_url",
      "title",
      "enable_caption",
      "enable_dynamic_duration",
      "disable_music_track",
      "enable_speech_enhancement",
      "start_time",
      "end_time"
    ],
    "title": "V3LipsyncBaseRequest",
    "required": [
      "video_url",
      "audio_url"
    ]
  },
  "fal-ai/heygen/v3/lipsync/speed": {
    "type": "object",
    "description": "Base request for lip-syncing a video (mode is determined by the endpoint).",
    "properties": {
      "enable_dynamic_duration": {
        "type": "boolean",
        "default": true,
        "description": "Allow duration adjustment to match the new audio.",
        "title": "Enable Dynamic Duration"
      },
      "video_url": {
        "type": "string",
        "examples": [
          "https://v3b.fal.media/files/b/0a9004c7/FM7Q5tK2b59x66Bl8HC0Z_vt-lang-en.mp4"
        ],
        "description": "URL of the source video to lip-sync.",
        "title": "Video Url"
      },
      "disable_music_track": {
        "type": "boolean",
        "default": false,
        "description": "Remove background music from the source video.",
        "title": "Disable Music Track"
      },
      "end_time": {
        "description": "End time in seconds for partial lipsync.",
        "anyOf": [
          {
            "type": "number",
            "minimum": 0
          },
          {
            "type": "null"
          }
        ],
        "title": "End Time"
      },
      "enable_caption": {
        "type": "boolean",
        "default": false,
        "description": "Generate captions in the output video.",
        "title": "Enable Caption"
      },
      "audio_url": {
        "type": "string",
        "examples": [
          "https://v3b.fal.media/files/b/example/new_audio.mp3"
        ],
        "description": "URL of the replacement audio file.",
        "title": "Audio Url"
      },
      "start_time": {
        "description": "Start time in seconds for partial lipsync.",
        "anyOf": [
          {
            "type": "number",
            "minimum": 0
          },
          {
            "type": "null"
          }
        ],
        "title": "Start Time"
      },
      "enable_speech_enhancement": {
        "type": "boolean",
        "default": false,
        "description": "Enhance the replacement audio quality.",
        "title": "Enable Speech Enhancement"
      },
      "title": {
        "description": "Optional title for the lipsync job.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "title": "Title"
      }
    },
    "x-fal-order-properties": [
      "video_url",
      "audio_url",
      "title",
      "enable_caption",
      "enable_dynamic_duration",
      "disable_music_track",
      "enable_speech_enhancement",
      "start_time",
      "end_time"
    ],
    "title": "V3LipsyncBaseRequest",
    "required": [
      "video_url",
      "audio_url"
    ]
  },
  "fal-ai/sam-3-1/video": {
    "title": "SAM31VideoInput",
    "type": "object",
    "required": [
      "video_url"
    ],
    "properties": {
      "video_output_type": {
        "title": "Video Output Type",
        "description": "The output type of the generated video.",
        "type": "string",
        "enum": [
          "X264 (.mp4)",
          "VP9 (.webm)"
        ],
        "default": "X264 (.mp4)"
      },
      "box_prompts": {
        "title": "Box Prompts",
        "description": "List of box prompt coordinates (x_min, y_min, x_max, y_max).",
        "type": "array",
        "default": [],
        "items": {
          "title": "BoxPromptBase",
          "type": "object",
          "properties": {
            "y_min": {
              "title": "Y Min",
              "description": "Y Min Coordinate of the box",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "x_max": {
              "title": "X Max",
              "description": "X Max Coordinate of the box",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "object_id": {
              "title": "Object Id",
              "description": "Optional object identifier. Boxes sharing an object id refine the same object.",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "x_min": {
              "title": "X Min",
              "description": "X Min Coordinate of the box",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "y_max": {
              "title": "Y Max",
              "description": "Y Max Coordinate of the box",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "x-fal-order-properties": [
            "x_min",
            "y_min",
            "x_max",
            "y_max",
            "object_id"
          ]
        }
      },
      "video_url": {
        "title": "Video Url",
        "description": "The URL of the video to be segmented.",
        "type": "string",
        "examples": [
          "https://storage.googleapis.com/falserverless/example_inputs/birefnet-video-input.mp4"
        ]
      },
      "point_prompts": {
        "title": "Point Prompts",
        "description": "List of point prompts",
        "type": "array",
        "default": [],
        "items": {
          "title": "PointPromptBase",
          "type": "object",
          "properties": {
            "y": {
              "title": "Y",
              "description": "Y Coordinate of the prompt",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "object_id": {
              "title": "Object Id",
              "description": "Optional object identifier. Prompts sharing an object id refine the same object. When a text prompt is also given, the id selects which detected object the points refine.",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "label": {
              "title": "Label",
              "description": "1 for foreground, 0 for background",
              "anyOf": [
                {
                  "type": "integer",
                  "enum": [
                    0,
                    1
                  ]
                },
                {
                  "type": "null"
                }
              ]
            },
            "x": {
              "title": "X",
              "description": "X Coordinate of the prompt",
              "anyOf": [
                {
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "x-fal-order-properties": [
            "x",
            "y",
            "label",
            "object_id"
          ]
        }
      },
      "max_num_objects": {
        "title": "Max Num Objects",
        "minimum": 1,
        "type": "integer",
        "description": "Maximum number of objects to track in the video.",
        "maximum": 128,
        "default": 16
      },
      "apply_mask": {
        "title": "Apply Mask",
        "description": "Apply the mask on the video.",
        "type": "boolean",
        "default": true
      },
      "prompt": {
        "title": "Prompt",
        "description": "Text prompt for segmentation. Use commas to track multiple objects (e.g., 'person, cloth').",
        "type": "string",
        "default": "",
        "examples": [
          "person",
          "person, cloth"
        ]
      },
      "detection_threshold": {
        "title": "Detection Threshold",
        "minimum": 0.1,
        "type": "number",
        "description": "Detection confidence threshold (0.0-1.0). Lower = more detections but less precise.",
        "maximum": 1,
        "default": 0.5
      }
    },
    "x-fal-order-properties": [
      "video_url",
      "prompt",
      "point_prompts",
      "box_prompts",
      "apply_mask",
      "video_output_type",
      "detection_threshold",
      "max_num_objects"
    ]
  },
  "fal-ai/seedvr/upscale/video": {
    "title": "SeedVRVideoInput",
    "type": "object",
    "required": [
      "video_url"
    ],
    "properties": {
      "output_quality": {
        "title": "Output Quality",
        "description": "The quality of the output video.",
        "type": "string",
        "enum": [
          "low",
          "medium",
          "high",
          "maximum"
        ],
        "default": "high"
      },
      "video_url": {
        "title": "Video Url",
        "description": "The input video to be processed",
        "type": "string",
        "examples": [
          "https://storage.googleapis.com/falserverless/example_inputs/seedvr-input.mp4"
        ]
      },
      "seed": {
        "title": "Seed",
        "description": "The random seed used for the generation process.",
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "target_resolution": {
        "title": "Target Resolution",
        "description": "The target resolution to upscale to when `upscale_mode` is `target`.",
        "type": "string",
        "enum": [
          "720p",
          "1080p",
          "1440p",
          "2160p"
        ],
        "default": "1080p"
      },
      "output_format": {
        "title": "Output Format",
        "description": "The format of the output video.",
        "type": "string",
        "enum": [
          "X264 (.mp4)",
          "VP9 (.webm)",
          "PRORES4444 (.mov)",
          "GIF (.gif)"
        ],
        "default": "X264 (.mp4)"
      },
      "sync_mode": {
        "title": "Sync Mode",
        "description": "If `True`, the media will be returned as a data URI and the output data won't be available in the request history.",
        "type": "boolean",
        "default": false
      },
      "upscale_mode": {
        "title": "Upscale Mode",
        "description": "The mode to use for the upscale. If 'target', the upscale factor will be calculated based on the target resolution. If 'factor', the upscale factor will be used directly.",
        "type": "string",
        "enum": [
          "target",
          "factor"
        ],
        "default": "factor"
      },
      "noise_scale": {
        "title": "Noise Scale",
        "description": "The noise scale to use for the generation process.",
        "minimum": 0,
        "type": "number",
        "multipleOf": 0.001,
        "maximum": 1,
        "default": 0.1
      },
      "enable_safety_checker": {
        "title": "Enable Safety Checker",
        "type": "boolean",
        "default": true
      },
      "output_write_mode": {
        "title": "Output Write Mode",
        "description": "The write mode of the output video.",
        "type": "string",
        "enum": [
          "fast",
          "balanced",
          "small"
        ],
        "default": "balanced"
      },
      "upscale_factor": {
        "title": "Upscale Factor",
        "description": "Upscaling factor to be used. Will multiply the dimensions with this factor when `upscale_mode` is `factor`.",
        "minimum": 1,
        "type": "number",
        "maximum": 10,
        "default": 2
      }
    },
    "x-fal-order-properties": [
      "enable_safety_checker",
      "video_url",
      "upscale_mode",
      "upscale_factor",
      "target_resolution",
      "seed",
      "noise_scale",
      "output_format",
      "output_quality",
      "output_write_mode",
      "sync_mode"
    ]
  },
  "minimax/h3-max/reframe-video": {
    "x-fal-order-properties": [
      "prompt",
      "video_url",
      "aspect_ratio",
      "resolution",
      "seed",
      "enable_safety_checker"
    ],
    "properties": {
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16",
          "1:1",
          "4:3",
          "3:4",
          "21:9",
          "9:21"
        ],
        "default": "16:9",
        "description": "Target canvas aspect ratio; the source is contain-fitted and the rest is outpainted.",
        "title": "Aspect Ratio",
        "type": "string"
      },
      "resolution": {
        "enum": [
          "480p",
          "768p",
          "1080p"
        ],
        "default": "768p",
        "description": "Target canvas resolution profile. 1080p uses learned latent upscaling from a native 768p reframe.",
        "title": "Resolution",
        "type": "string"
      },
      "seed": {
        "anyOf": [
          {
            "maximum": 4294967295,
            "minimum": 0,
            "type": "integer"
          },
          {
            "type": "null"
          }
        ],
        "title": "Seed"
      },
      "prompt": {
        "maxLength": 50000,
        "default": "",
        "description": "Optional guidance for the new surroundings. Expansion captions the source automatically.",
        "title": "Prompt",
        "type": "string"
      },
      "enable_safety_checker": {
        "default": true,
        "title": "Enable Safety Checker",
        "type": "boolean"
      },
      "video_url": {
        "description": "Source video, 0.25 to 300 seconds; fitted onto the target canvas with its timeline and audio preserved.",
        "title": "Video Url",
        "type": "string"
      }
    },
    "title": "TurboReframeVideoInput",
    "additionalProperties": false,
    "required": [
      "video_url"
    ],
    "type": "object"
  },
  "topaz/interpolate/video": {
    "properties": {
      "model": {
        "description": "Frame interpolation model. Apollo is general-purpose; Chronos targets real-world motion; Aion handles extreme/complex motion.",
        "default": "Apollo",
        "title": "Model",
        "enum": [
          "Apollo",
          "Chronos",
          "Aion"
        ],
        "type": "string"
      },
      "video_url": {
        "examples": [
          "https://v3.fal.media/files/kangaroo/y5-1YTGpun17eSeggZMzX_video-1733468228.mp4"
        ],
        "description": "URL of the video to retime / interpolate",
        "title": "Video Url",
        "type": "string"
      },
      "H264_output": {
        "description": "Whether to use H264 codec for output video. Default is H265.",
        "default": false,
        "title": "H264 Output",
        "type": "boolean"
      },
      "target_fps": {
        "maximum": 120,
        "default": 60,
        "minimum": 16,
        "title": "Target Fps",
        "description": "Target frames per second for the interpolated output.",
        "type": "integer"
      },
      "slowdown_factor": {
        "maximum": 8,
        "default": 1,
        "minimum": 1,
        "title": "Slowdown Factor",
        "description": "Slow-motion factor: 2 makes the output twice as long at the target FPS (2x slow motion), up to 8x. 1 keeps the original speed. The extra generated frames are billed like interpolated frames.",
        "type": "integer"
      },
      "enable_safety_checker": {
        "default": true,
        "title": "Enable Safety Checker",
        "type": "boolean"
      }
    },
    "title": "VideoFrameInterpolationRequest",
    "x-fal-order-properties": [
      "enable_safety_checker",
      "video_url",
      "model",
      "target_fps",
      "slowdown_factor",
      "H264_output"
    ],
    "type": "object",
    "required": [
      "video_url"
    ]
  },
  "topaz/upscale/video/precision": {
    "properties": {
      "halo": {
        "description": "Halo reduction level (0.0-1.0). Default varies by model.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ],
        "title": "Halo"
      },
      "model": {
        "description": "Precision (non-generative) enhancement model. Proteus fits most real-world footage; Proteus Natural is a softer variant; Iris recovers faces; Dione deinterlaces legacy/interlaced sources; Artemis denoises and sharpens degraded footage; Gaia refines high-quality footage and CG (Gaia 2 upscales animation at 2x); Rhea maximizes fine detail via an internal 4x pass; Theia gives manual detail/fidelity control.",
        "default": "Proteus",
        "title": "Model",
        "enum": [
          "Proteus",
          "Proteus Natural",
          "Iris",
          "Iris Low Quality",
          "Dione DV",
          "Dione TV",
          "Dione Robust",
          "Dione Dehalo",
          "Dione Robust Dehalo",
          "Artemis High Quality",
          "Artemis Medium Quality",
          "Artemis Low Quality",
          "Artemis Strong Halo",
          "Artemis Medium Halo",
          "Artemis Aliasing & Moire",
          "Gaia HQ",
          "Gaia CG",
          "Gaia 2",
          "Rhea",
          "Theia Fine Tune Detail",
          "Theia Fine Tune Fidelity"
        ],
        "type": "string"
      },
      "compression": {
        "description": "Compression artifact removal level (0.0-1.0). Default varies by model.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ],
        "title": "Compression"
      },
      "H264_output": {
        "description": "Whether to use H264 codec for output video. Default is H265.",
        "default": false,
        "title": "H264 Output",
        "type": "boolean"
      },
      "recover_detail": {
        "description": "Recover original detail level (0.0-1.0). Higher values preserve more original detail.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ],
        "title": "Recover Detail"
      },
      "enable_safety_checker": {
        "default": true,
        "title": "Enable Safety Checker",
        "type": "boolean"
      },
      "upscale_factor": {
        "maximum": 4,
        "default": 2,
        "minimum": 1,
        "title": "Upscale Factor",
        "description": "Factor to upscale the video by (e.g. 2.0 doubles width and height)",
        "type": "number"
      },
      "video_url": {
        "examples": [
          "https://v3.fal.media/files/kangaroo/y5-1YTGpun17eSeggZMzX_video-1733468228.mp4"
        ],
        "description": "URL of the video to upscale",
        "title": "Video Url",
        "type": "string"
      },
      "noise": {
        "description": "Noise reduction level (0.0-1.0). Default varies by model.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ],
        "title": "Noise"
      },
      "target_fps": {
        "description": "Target FPS for the output. Frame interpolation is enabled only when this differs from the source FPS.",
        "anyOf": [
          {
            "minimum": 16,
            "maximum": 60,
            "type": "integer"
          },
          {
            "type": "null"
          }
        ],
        "title": "Target Fps"
      },
      "grain": {
        "description": "Film grain amount (0.0-0.1). Default varies by model.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 0.1,
            "type": "number",
            "multipleOf": 0.01
          },
          {
            "type": "null"
          }
        ],
        "title": "Grain"
      }
    },
    "title": "VideoPrecisionUpscaleRequest",
    "x-fal-order-properties": [
      "enable_safety_checker",
      "video_url",
      "model",
      "upscale_factor",
      "target_fps",
      "compression",
      "noise",
      "halo",
      "grain",
      "recover_detail",
      "H264_output"
    ],
    "type": "object",
    "required": [
      "video_url"
    ]
  },
  "veed/clean-audio": {
    "required": [
      "audio_url"
    ],
    "type": "object",
    "title": "DenoiseInput",
    "x-fal-order-properties": [
      "audio_url",
      "strength",
      "target_lufs",
      "output_format"
    ],
    "properties": {
      "output_format": {
        "default": "flac",
        "type": "string",
        "title": "Output format",
        "description": "Container for the 48 kHz mono 16-bit output. FLAC is lossless at about half the size of WAV.",
        "enum": [
          "flac",
          "wav"
        ]
      },
      "target_lufs": {
        "default": -19,
        "title": "Target loudness (LUFS)",
        "description": "Integrated loudness of the output (ITU-R BS.1770). The default -19 LUFS is the level the VEED editor delivers; true peak is capped at -1.1 dBTP. Pass null through the API to skip loudness normalization and keep the input level.",
        "anyOf": [
          {
            "minimum": -40,
            "type": "number",
            "maximum": -8
          },
          {
            "type": "null"
          }
        ]
      },
      "audio_url": {
        "type": "string",
        "title": "Audio",
        "description": "The recording to clean. Any audio or video ffmpeg can decode (wav, mp3, m4a, aac, ogg, mp4, mov, webm, ...); a video's audio track is used (call /video to get the video back with the cleaned track) and multi-channel input is mixed down to mono. Up to 30 minutes and 512 MB. A public URL or a data URI.",
        "examples": [
          "https://v3b.fal.media/files/b/0aaaa91c/5KspxZ3psz3KmDvSeYVk__noisy_example.m4a"
        ]
      },
      "strength": {
        "default": 0.874,
        "minimum": 0,
        "maximum": 1,
        "type": "number",
        "title": "Strength",
        "description": "How much of the original is allowed to remain under speech: the suppression floor is 1 - strength (the default 0.874 is the validated -18 dB). Lower keeps more room tone behind the voice; silence between words is always fully cleaned."
      }
    }
  }
};
