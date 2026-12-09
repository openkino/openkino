import {falV7VideoGenSchemas} from './fal-schemas-v7-video-gen';
import {falV7VideoToolsSchemas} from './fal-schemas-v7-video-tools';
import {falV7ImageSchemas} from './fal-schemas-v7-image';
import {falV7AudioSchemas} from './fal-schemas-v7-audio';
const falV6InputSchemas = {
  "elevenlabs/tts/eleven-v4": {
    "type": "object",
    "required": [
      "text"
    ],
    "properties": {
      "output_format": {
        "type": "string",
        "enum": [
          "mp3_22050_32",
          "mp3_44100_32",
          "mp3_44100_64",
          "mp3_44100_96",
          "mp3_44100_128",
          "mp3_44100_192",
          "pcm_8000",
          "pcm_16000",
          "pcm_22050",
          "pcm_24000",
          "pcm_44100",
          "pcm_48000",
          "ulaw_8000",
          "alaw_8000",
          "opus_48000_32",
          "opus_48000_64",
          "opus_48000_96",
          "opus_48000_128",
          "opus_48000_192"
        ]
      },
      "stability": {
        "minimum": 0,
        "type": "number",
        "maximum": 1
      },
      "voice": {
        "type": "string"
      },
      "language_code": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "similarity_boost": {
        "minimum": 0,
        "type": "number",
        "maximum": 1
      },
      "seed": {
        "anyOf": [
          {
            "minimum": 0,
            "type": "integer",
            "maximum": 4294967295
          },
          {
            "type": "null"
          }
        ]
      },
      "text": {
        "type": "string",
        "maxLength": 5000,
        "minLength": 1
      },
      "timestamps": {
        "type": "boolean"
      },
      "apply_text_normalization": {
        "type": "string",
        "enum": [
          "auto",
          "on",
          "off"
        ]
      }
    }
  },
  "fal-ai/minimax/speech-2.8-hd": {
    "type": "object",
    "properties": {
      "normalization_setting": {
        "type": "object",
        "properties": {
          "target_range": {
            "type": "number",
            "minimum": 0,
            "maximum": 20
          },
          "target_peak": {
            "type": "number",
            "minimum": -3,
            "maximum": 0
          },
          "target_loudness": {
            "type": "number",
            "minimum": -70,
            "maximum": -10
          },
          "enabled": {
            "type": "boolean"
          }
        }
      },
      "output_format": {
        "type": "string",
        "enum": [
          "url",
          "hex"
        ]
      },
      "audio_setting": {
        "type": "object",
        "properties": {
          "sample_rate": {
            "type": "integer",
            "enum": [
              8000,
              16000,
              22050,
              24000,
              32000,
              44100
            ]
          },
          "format": {
            "type": "string",
            "enum": [
              "mp3",
              "pcm",
              "flac"
            ]
          },
          "channel": {
            "type": "integer",
            "enum": [
              1,
              2
            ]
          },
          "bitrate": {
            "type": "integer",
            "enum": [
              32000,
              64000,
              128000,
              256000
            ]
          }
        }
      },
      "pronunciation_dict": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "tone_list": {
                "type": "array",
                "items": {
                  "type": "string"
                }
              }
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "voice_modify": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "intensity": {
                "type": "integer",
                "minimum": -100,
                "maximum": 100
              },
              "pitch": {
                "type": "integer",
                "minimum": -100,
                "maximum": 100
              },
              "timbre": {
                "type": "integer",
                "minimum": -100,
                "maximum": 100
              }
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "language_boost": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "Chinese",
              "Chinese,Yue",
              "English",
              "Arabic",
              "Russian",
              "Spanish",
              "French",
              "Portuguese",
              "German",
              "Turkish",
              "Dutch",
              "Ukrainian",
              "Vietnamese",
              "Indonesian",
              "Japanese",
              "Italian",
              "Korean",
              "Thai",
              "Polish",
              "Romanian",
              "Greek",
              "Czech",
              "Finnish",
              "Hindi",
              "Bulgarian",
              "Danish",
              "Hebrew",
              "Malay",
              "Slovak",
              "Swedish",
              "Croatian",
              "Hungarian",
              "Norwegian",
              "Slovenian",
              "Catalan",
              "Nynorsk",
              "Afrikaans",
              "auto"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "voice_setting": {
        "type": "object",
        "properties": {
          "pitch": {
            "type": "integer",
            "minimum": -12,
            "maximum": 12
          },
          "voice_id": {
            "type": "string",
            "minLength": 1
          },
          "emotion": {
            "anyOf": [
              {
                "type": "string",
                "enum": [
                  "happy",
                  "sad",
                  "angry",
                  "fearful",
                  "disgusted",
                  "surprised",
                  "neutral"
                ]
              },
              {
                "type": "null"
              }
            ]
          },
          "vol": {
            "type": "number",
            "minimum": 0.01,
            "maximum": 10
          },
          "speed": {
            "type": "number",
            "minimum": 0.5,
            "maximum": 2
          },
          "english_normalization": {
            "type": "boolean"
          }
        }
      },
      "prompt": {
        "type": "string",
        "maxLength": 10000,
        "minLength": 1
      }
    },
    "required": [
      "prompt"
    ]
  },
  "kling/v4/image-to-video": {
    "type": "object",
    "required": [
      "start_image_url"
    ],
    "properties": {
      "start_image_url": {
        "type": "string"
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "prompt": {
        "anyOf": [
          {
            "maxLength": 26000,
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "integer",
        "minimum": 3,
        "maximum": 30
      },
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "middle_image_urls": {
        "anyOf": [
          {
            "maxItems": 8,
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "multi_prompt": {
        "anyOf": [
          {
            "minItems": 1,
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "prompt"
              ],
              "properties": {
                "prompt": {
                  "minLength": 1,
                  "type": "string",
                  "maxLength": 512
                },
                "duration": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 30
                }
              }
            }
          },
          {
            "type": "null"
          }
        ]
      }
    }
  },
  "minimax/music-3": {
    "properties": {
      "duration": {
        "maximum": 300,
        "minimum": 1,
        "type": "number"
      },
      "guidance_scale": {
        "maximum": 20,
        "minimum": 0,
        "type": "number"
      },
      "prompt": {
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "lyrics": {
        "type": "string"
      },
      "num_inference_steps": {
        "maximum": 100,
        "minimum": 1,
        "type": "integer"
      },
      "seed": {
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
    "type": "object",
    "required": [
      "prompt",
      "lyrics"
    ]
  },
  "fal-ai/heygen/avatar4/image-to-video": {
    "type": "object",
    "properties": {
      "prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "audio_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "expression": {
        "anyOf": [
          {
            "type": "string",
            "const": "happy"
          },
          {
            "type": "null"
          }
        ]
      },
      "voice": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "enum": [
          "Warm Pro Narrator",
          "Chill Brian",
          "Ivy",
          "John Doe",
          "Monika Sogam",
          "Hope ",
          "Archer ",
          "Brittney",
          "Patrick",
          "David Castlemore",
          "Michael C",
          "Adam Stone ",
          "Juniper",
          "Cassidy ",
          "Jessica Anne Bogart",
          "Arabella",
          "Andrew",
          "Spuds Oxley ",
          "Grace Elder",
          "Helen",
          "Canyon Rivers",
          "Derya - Lifelike - Excited 🤩",
          "Mellow Marcus",
          "Jack Sterling - Broadcaster 🎙️",
          "Brenda - UGC - 1.mp4",
          "Reid",
          "Reagan",
          "Terry",
          "Jenny",
          "Radio Rick",
          "Denise",
          "Tim in car - Excited 🤩",
          "Iskander",
          "Thompson",
          "Delicate Daisy - Excited 🤩",
          "Kingston",
          "George UGC 1",
          "Bold Blake",
          "Jane",
          "Expressive Evan",
          "Marianne - IA",
          "Aaron",
          "Modern Recipe Host - Voice 1",
          "Willow",
          "Cute Chloe - Friendly 😊",
          "Rafael",
          "June - Lifelike",
          "Crisp Chloe",
          "Slick Simon",
          "Nassim - Informative",
          "Baritone Ben",
          "Maxwell",
          "Ellie Faye - Excited 🤩",
          "Milani",
          "Feisty Fiona - Excited 🤩",
          "Professor Dean",
          "Rose - UGC - 1.mp4",
          "Shona",
          "Hudson Wilder",
          "Ann - IA",
          "Alastair Kensington",
          "Oxley",
          "Christina",
          "Andrew Rizz ",
          "Peyton",
          "Gerardo - Outdoor",
          "Chloe - Lifelike",
          "Stephanie",
          "Anthony - IA",
          "Signal - Voice 1",
          "Luca",
          "Lisa - Voice 1",
          "T.W.Tucker",
          "Jack Sullivan - Serious 😐",
          "Winter",
          "Mireia - Lifelike",
          "Georgia",
          "Stella",
          "Masha - Lifelike",
          "Charming Charles - Friendly 😊",
          "Serenity",
          "Annie - Excited",
          "Ralph",
          "Bethany",
          "Dominic",
          "Mason Finn",
          "Leena",
          "Veteran Victor",
          "Tamara",
          "Nik Public",
          "Calm Chloe",
          "Sevik",
          "Reilly",
          "Raul",
          "Imposing Ian",
          "Relaxed Ray",
          "Dexter - Professional",
          "Relaxed Rick",
          "Edwin",
          "Rupert Blackwood",
          "Ginny",
          "Hope"
        ]
      },
      "talking_style": {
        "type": "string",
        "enum": [
          "stable",
          "expressive"
        ]
      },
      "resolution": {
        "type": "string",
        "enum": [
          "360p",
          "480p",
          "540p",
          "720p",
          "1080p"
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "background": {
        "type": "object",
        "properties": {
          "type": {
            "type": "string",
            "enum": [
              "color",
              "image",
              "video"
            ]
          },
          "value": {
            "type": "string"
          }
        }
      },
      "image_url": {
        "type": "string"
      },
      "aspect_ratio": {
        "type": "string",
        "enum": [
          "16:9",
          "9:16",
          "4:5",
          "5:4",
          "1:1",
          "auto"
        ]
      },
      "caption": {
        "type": "boolean"
      }
    },
    "required": [
      "image_url"
    ]
  },
  "kling/v4/reference-to-video": {
    "type": "object",
    "properties": {
      "image_urls": {
        "anyOf": [
          {
            "maxItems": 10,
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "anyOf": [
          {
            "maxLength": 26000,
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "elements": {
        "anyOf": [
          {
            "maxItems": 7,
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "video_url": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "voice_id": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "reference_image_urls": {
                  "anyOf": [
                    {
                      "maxItems": 3,
                      "type": "array",
                      "items": {
                        "type": "string"
                      }
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "frontal_image_url": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                }
              }
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "voice_ids": {
        "anyOf": [
          {
            "maxItems": 3,
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "multi_prompt": {
        "anyOf": [
          {
            "minItems": 1,
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "prompt"
              ],
              "properties": {
                "prompt": {
                  "minLength": 1,
                  "type": "string",
                  "maxLength": 512
                },
                "duration": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 30
                }
              }
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "start_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "video_urls": {
        "anyOf": [
          {
            "maxItems": 5,
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "16:9",
          "9:16",
          "1:1",
          "21:9"
        ],
        "type": "string"
      },
      "middle_image_urls": {
        "anyOf": [
          {
            "maxItems": 8,
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "integer",
        "minimum": 3,
        "maximum": 30
      }
    }
  },
  "kling/v4/text-to-video": {
    "type": "object",
    "properties": {
      "resolution": {
        "enum": [
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "duration": {
        "type": "integer",
        "minimum": 3,
        "maximum": 30
      },
      "prompt": {
        "anyOf": [
          {
            "maxLength": 26000,
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16",
          "1:1",
          "21:9"
        ],
        "type": "string"
      },
      "multi_prompt": {
        "anyOf": [
          {
            "minItems": 1,
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "prompt"
              ],
              "properties": {
                "prompt": {
                  "minLength": 1,
                  "type": "string",
                  "maxLength": 512
                },
                "duration": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 30
                }
              }
            }
          },
          {
            "type": "null"
          }
        ]
      }
    }
  },
  "fal-ai/elevenlabs/sound-effects/v2": {
    "type": "object",
    "required": [
      "text"
    ],
    "properties": {
      "output_format": {
        "type": "string",
        "enum": [
          "mp3_22050_32",
          "mp3_44100_32",
          "mp3_44100_64",
          "mp3_44100_96",
          "mp3_44100_128",
          "mp3_44100_192",
          "pcm_8000",
          "pcm_16000",
          "pcm_22050",
          "pcm_24000",
          "pcm_44100",
          "pcm_48000",
          "ulaw_8000",
          "alaw_8000",
          "opus_48000_32",
          "opus_48000_64",
          "opus_48000_96",
          "opus_48000_128",
          "opus_48000_192"
        ]
      },
      "loop": {
        "type": "boolean"
      },
      "text": {
        "type": "string",
        "maxLength": 450
      },
      "prompt_influence": {
        "minimum": 0,
        "type": "number",
        "maximum": 1
      },
      "duration_seconds": {
        "anyOf": [
          {
            "minimum": 0.5,
            "type": "number",
            "maximum": 22
          },
          {
            "type": "null"
          }
        ]
      }
    }
  },
  "google/gemini-omni-flash/v1.2/text-to-video": {type:"object",required:["prompt"],properties:{prompt:{type:"string",minLength:1,maxLength:26000},duration:{type:"integer",minimum:3,maximum:15},resolution:{type:"string",enum:["360p","720p","1080p","4k"]},aspect_ratio:{type:"string",enum:["16:9","9:16"]}}},
  "google/gemini-omni-flash/v1.2/image-to-video": {type:"object",required:["prompt","image_url"],properties:{prompt:{type:"string",minLength:1,maxLength:26000},image_url:{type:"string"},end_image_url:{type:"string"},duration:{type:"integer",minimum:3,maximum:15},resolution:{type:"string",enum:["360p","720p","1080p","4k"]},aspect_ratio:{type:"string",enum:["16:9","9:16"]}}},
  "google/gemini-omni-flash/v1.2/reference-to-video": {type:"object",required:["prompt"],properties:{prompt:{type:"string",minLength:1,maxLength:26000},image_urls:{type:"array",maxItems:6,items:{type:"string"}},video_urls:{type:"array",maxItems:3,items:{type:"string"}},reference_video_urls:{type:"array",maxItems:3,items:{type:"string"}},duration:{type:"integer",minimum:3,maximum:15},resolution:{type:"string",enum:["360p","720p","1080p","4k"]},aspect_ratio:{type:"string",enum:["16:9","9:16"]}}},
  "kling/v4/flash/text-to-video": {type:"object",required:["prompt"],properties:{prompt:{type:"string",minLength:1,maxLength:26000},duration:{type:"integer",minimum:3,maximum:20},resolution:{type:"string",const:"720p"},aspect_ratio:{type:"string",enum:["16:9","9:16","1:1","21:9"]}}},
  "kling/v4/flash/image-to-video": {type:"object",required:["start_image_url"],properties:{start_image_url:{type:"string"},prompt:{type:"string",maxLength:26000},duration:{type:"integer",minimum:3,maximum:20},resolution:{type:"string",const:"720p"}}},
  "kling/v4/flash/reference-to-video": {type:"object",required:["prompt"],properties:{prompt:{type:"string",minLength:1,maxLength:26000},image_urls:{type:"array",maxItems:10,items:{type:"string"}},video_urls:{type:"array",maxItems:5,items:{type:"string"}},duration:{type:"integer",minimum:3,maximum:20},resolution:{type:"string",const:"720p"},aspect_ratio:{type:"string",enum:["16:9","9:16","1:1","21:9","auto"]}}}
};

// Official fal input snapshots, retrieved 2026-10-24. No response schemas or credentials.
export const falInputSchemas:Record<string,unknown> = {
  ...falV6InputSchemas,
  ...falV7VideoGenSchemas,...falV7VideoToolsSchemas,...falV7ImageSchemas,...falV7AudioSchemas,
  // Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/api
  "fal-ai/veo3.1": {
    "properties": {
      "generate_audio": {
        "type": "boolean"
      },
      "duration": {
        "enum": [
          "4s",
          "6s",
          "8s"
        ],
        "type": "string"
      },
      "negative_prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p",
          "4k"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "safety_tolerance": {
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ],
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16"
        ],
        "type": "string"
      },
      "auto_fix": {
        "type": "boolean"
      },
      "seed": {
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
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/fast/first-last-frame-to-video/api
  "fal-ai/veo3.1/fast/first-last-frame-to-video": {
    "properties": {
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "generate_audio": {
        "type": "boolean"
      },
      "duration": {
        "enum": [
          "4s",
          "6s",
          "8s"
        ],
        "type": "string"
      },
      "negative_prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p",
          "4k"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "safety_tolerance": {
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ],
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "16:9",
          "9:16"
        ],
        "type": "string"
      },
      "last_frame_url": {
        "type": "string"
      },
      "auto_fix": {
        "type": "boolean"
      },
      "first_frame_url": {
        "type": "string"
      }
    },
    "type": "object",
    "required": [
      "prompt",
      "first_frame_url",
      "last_frame_url"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/fast/image-to-video/api
  "fal-ai/veo3.1/fast/image-to-video": {
    "properties": {
      "generate_audio": {
        "type": "boolean"
      },
      "duration": {
        "enum": [
          "4s",
          "6s",
          "8s"
        ],
        "type": "string"
      },
      "negative_prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p",
          "4k"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "safety_tolerance": {
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ],
        "type": "string"
      },
      "image_url": {
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "16:9",
          "9:16"
        ],
        "type": "string"
      },
      "auto_fix": {
        "type": "boolean"
      },
      "seed": {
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
    "type": "object",
    "required": [
      "prompt",
      "image_url"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/fast/reference-to-video/api
  "fal-ai/veo3.1/fast/reference-to-video": {
    "properties": {
      "generate_audio": {
        "type": "boolean"
      },
      "image_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "duration": {
        "type": "string",
        "const": "8s"
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p",
          "4k"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "safety_tolerance": {
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ],
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16"
        ],
        "type": "string"
      },
      "auto_fix": {
        "type": "boolean"
      }
    },
    "type": "object",
    "required": [
      "prompt",
      "image_urls"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/first-last-frame-to-video/api
  "fal-ai/veo3.1/first-last-frame-to-video": {
    "properties": {
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "generate_audio": {
        "type": "boolean"
      },
      "duration": {
        "enum": [
          "4s",
          "6s",
          "8s"
        ],
        "type": "string"
      },
      "negative_prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p",
          "4k"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "safety_tolerance": {
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ],
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "16:9",
          "9:16"
        ],
        "type": "string"
      },
      "last_frame_url": {
        "type": "string"
      },
      "auto_fix": {
        "type": "boolean"
      },
      "first_frame_url": {
        "type": "string"
      }
    },
    "type": "object",
    "required": [
      "prompt",
      "first_frame_url",
      "last_frame_url"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/image-to-video/api
  "fal-ai/veo3.1/image-to-video": {
    "properties": {
      "generate_audio": {
        "type": "boolean"
      },
      "duration": {
        "enum": [
          "4s",
          "6s",
          "8s"
        ],
        "type": "string"
      },
      "negative_prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p",
          "4k"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "safety_tolerance": {
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ],
        "type": "string"
      },
      "image_url": {
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "16:9",
          "9:16"
        ],
        "type": "string"
      },
      "auto_fix": {
        "type": "boolean"
      },
      "seed": {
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
    "type": "object",
    "required": [
      "prompt",
      "image_url"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/reference-to-video/api
  "fal-ai/veo3.1/reference-to-video": {
    "properties": {
      "generate_audio": {
        "type": "boolean"
      },
      "image_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "duration": {
        "type": "string",
        "const": "8s"
      },
      "resolution": {
        "enum": [
          "720p",
          "1080p",
          "4k"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "safety_tolerance": {
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ],
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16"
        ],
        "type": "string"
      },
      "auto_fix": {
        "type": "boolean"
      }
    },
    "type": "object",
    "required": [
      "prompt",
      "image_urls"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/xai/grok-imagine-video/v1.5/image-to-video/api
  "xai/grok-imagine-video/v1.5/image-to-video": {
    "properties": {
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "prompt": {
        "maxLength": 4096,
        "type": "string"
      },
      "image_url": {
        "type": "string"
      },
      "duration": {
        "minimum": 1,
        "maximum": 15,
        "type": "integer"
      }
    },
    "type": "object",
    "required": [
      "prompt",
      "image_url"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/xai/grok-imagine-video/v1.5/lite/image-to-video/api
  "xai/grok-imagine-video/v1.5/lite/image-to-video": {
    "properties": {
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "prompt": {
        "maxLength": 4096,
        "type": "string"
      },
      "image_url": {
        "type": "string"
      },
      "duration": {
        "minimum": 1,
        "maximum": 15,
        "type": "integer"
      }
    },
    "type": "object",
    "required": [
      "prompt",
      "image_url"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/xai/grok-imagine-video/v1.5/lite/text-to-video/api
  "xai/grok-imagine-video/v1.5/lite/text-to-video": {
    "properties": {
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "prompt": {
        "maxLength": 4096,
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "4:3",
          "3:2",
          "1:1",
          "2:3",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "duration": {
        "minimum": 1,
        "maximum": 15,
        "type": "integer"
      }
    },
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/xai/grok-imagine-video/v1.5/reference-to-video/api
  "xai/grok-imagine-video/v1.5/reference-to-video": {
    "properties": {
      "resolution": {
        "enum": [
          "480p",
          "720p"
        ],
        "type": "string"
      },
      "duration": {
        "minimum": 1,
        "maximum": 15,
        "type": "integer"
      },
      "prompt": {
        "maxLength": 4096,
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "4:3",
          "3:2",
          "1:1",
          "2:3",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "reference_image_urls": {
        "minItems": 1,
        "maxItems": 7,
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    },
    "type": "object",
    "required": [
      "prompt",
      "reference_image_urls"
    ]
  },
  // Verified 2026-10-28: https://fal.ai/models/xai/grok-imagine-video/v1.5/text-to-video/api
  "xai/grok-imagine-video/v1.5/text-to-video": {
    "properties": {
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "prompt": {
        "maxLength": 4096,
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "4:3",
          "3:2",
          "1:1",
          "2:3",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "duration": {
        "minimum": 1,
        "maximum": 15,
        "type": "integer"
      }
    },
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  "bytedance/seedance-2.0/image-to-video": {
    "type": "object",
    "properties": {
      "prompt": {
        "type": "string"
      },
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "generate_audio": {
        "type": "boolean"
      },
      "aspect_ratio": {
        "type": "string",
        "enum": [
          "auto",
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ]
      },
      "image_url": {
        "type": "string"
      },
      "bitrate_mode": {
        "type": "string",
        "enum": [
          "standard",
          "high"
        ]
      },
      "resolution": {
        "type": "string",
        "enum": [
          "480p",
          "720p",
          "1080p",
          "4k"
        ]
      },
      "codec": {
        "type": "string",
        "enum": [
          "auto",
          "H264",
          "H265"
        ]
      },
      "end_user_id": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "string",
        "enum": [
          "auto",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15"
        ]
      }
    },
    "required": [
      "prompt",
      "image_url"
    ]
  },
  "bytedance/seedance-2.0/reference-to-video": {
    "type": "object",
    "properties": {
      "prompt": {
        "type": "string"
      },
      "generate_audio": {
        "type": "boolean"
      },
      "video_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3
      },
      "audio_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3
      },
      "aspect_ratio": {
        "type": "string",
        "enum": [
          "auto",
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ]
      },
      "resolution": {
        "type": "string",
        "enum": [
          "480p",
          "720p",
          "1080p",
          "4k"
        ]
      },
      "bitrate_mode": {
        "type": "string",
        "enum": [
          "standard",
          "high"
        ]
      },
      "image_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 9
      },
      "codec": {
        "type": "string",
        "enum": [
          "auto",
          "H264",
          "H265"
        ]
      },
      "end_user_id": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "string",
        "enum": [
          "auto",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15"
        ]
      }
    },
    "required": [
      "prompt"
    ]
  },
  "bytedance/seedance-2.0/text-to-video": {
    "type": "object",
    "properties": {
      "prompt": {
        "type": "string"
      },
      "generate_audio": {
        "type": "boolean"
      },
      "aspect_ratio": {
        "type": "string",
        "enum": [
          "auto",
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ]
      },
      "resolution": {
        "type": "string",
        "enum": [
          "480p",
          "720p",
          "1080p",
          "4k"
        ]
      },
      "bitrate_mode": {
        "type": "string",
        "enum": [
          "standard",
          "high"
        ]
      },
      "end_user_id": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "codec": {
        "type": "string",
        "enum": [
          "auto",
          "H264",
          "H265"
        ]
      },
      "duration": {
        "type": "string",
        "enum": [
          "auto",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15"
        ]
      }
    },
    "required": [
      "prompt"
    ]
  },
  "bytedance/seedance-2.5/image-to-video": {
    "properties": {
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "enum": [
          "auto",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "17",
          "18",
          "19",
          "20",
          "21",
          "22",
          "23",
          "24",
          "25",
          "26",
          "27",
          "28",
          "29",
          "30"
        ],
        "type": "string"
      },
      "image_url": {
        "type": "string"
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "draft": {
        "type": "boolean"
      },
      "bitrate_mode": {
        "enum": [
          "standard",
          "high"
        ],
        "type": "string"
      },
      "end_user_id": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "generate_audio": {
        "type": "boolean"
      },
      "aspect_ratio": {
        "type": "string",
        "const": "auto"
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string"
      }
    },
    "required": [
      "image_url"
    ],
    "type": "object"
  },
  "bytedance/seedance-2.5/reference-to-video": {
    "properties": {
      "duration": {
        "enum": [
          "auto",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "17",
          "18",
          "19",
          "20",
          "21",
          "22",
          "23",
          "24",
          "25",
          "26",
          "27",
          "28",
          "29",
          "30"
        ],
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "audio_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "generate_audio": {
        "type": "boolean"
      },
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "video_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "bitrate_mode": {
        "enum": [
          "standard",
          "high"
        ],
        "type": "string"
      },
      "end_user_id": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "draft": {
        "type": "boolean"
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "image_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "task": {
        "enum": [
          "auto",
          "reference",
          "editing",
          "extension"
        ],
        "type": "string"
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string"
      }
    },
    "type": "object"
  },
  "bytedance/seedance-2.5/text-to-video": {
    "properties": {
      "duration": {
        "enum": [
          "auto",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "17",
          "18",
          "19",
          "20",
          "21",
          "22",
          "23",
          "24",
          "25",
          "26",
          "27",
          "28",
          "29",
          "30"
        ],
        "type": "string"
      },
      "prompt": {
        "type": "string"
      },
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "draft": {
        "type": "boolean"
      },
      "bitrate_mode": {
        "enum": [
          "standard",
          "high"
        ],
        "type": "string"
      },
      "end_user_id": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "generate_audio": {
        "type": "boolean"
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string"
      }
    },
    "required": [
      "prompt"
    ],
    "type": "object"
  },
  "bytedance/seedance-2.5/us/reference-to-video": {
    "properties": {
      "duration": {
        "enum": [
          "auto",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "17",
          "18",
          "19",
          "20",
          "21",
          "22",
          "23",
          "24",
          "25",
          "26",
          "27",
          "28",
          "29",
          "30"
        ],
        "type": "string"
      },
      "audio_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "generate_audio": {
        "type": "boolean"
      },
      "resolution": {
        "enum": [
          "480p",
          "720p",
          "1080p"
        ],
        "type": "string"
      },
      "video_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "bitrate_mode": {
        "enum": [
          "standard",
          "high"
        ],
        "type": "string"
      },
      "end_user_id": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "task": {
        "enum": [
          "auto",
          "reference",
          "editing",
          "extension"
        ],
        "type": "string"
      },
      "image_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "aspect_ratio": {
        "enum": [
          "auto",
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string"
      }
    },
    "type": "object"
  },
  "fal-ai/bytedance/seedream/v4.5/edit": {
    "properties": {
      "prompt": {
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "sync_mode": {
        "type": "boolean"
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "max_images": {
        "minimum": 1,
        "maximum": 6,
        "type": "integer"
      },
      "image_size": {
        "anyOf": [
          {
            "properties": {
              "height": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              },
              "width": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              }
            },
            "type": "object"
          },
          {
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto_2K",
              "auto_4K"
            ],
            "type": "string"
          }
        ]
      },
      "image_urls": {
        "items": {
          "type": "string"
        },
        "type": "array"
      },
      "num_images": {
        "minimum": 1,
        "maximum": 6,
        "type": "integer"
      }
    },
    "required": [
      "prompt",
      "image_urls"
    ],
    "type": "object"
  },
  "fal-ai/bytedance/seedream/v4.5/text-to-image": {
    "properties": {
      "prompt": {
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "sync_mode": {
        "type": "boolean"
      },
      "num_images": {
        "minimum": 1,
        "maximum": 6,
        "type": "integer"
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "max_images": {
        "minimum": 1,
        "maximum": 6,
        "type": "integer"
      },
      "image_size": {
        "anyOf": [
          {
            "properties": {
              "height": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              },
              "width": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              }
            },
            "type": "object"
          },
          {
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto_2K",
              "auto_4K"
            ],
            "type": "string"
          }
        ]
      }
    },
    "required": [
      "prompt"
    ],
    "type": "object"
  },
  "fal-ai/flux-2-pro": {
    "properties": {
      "prompt": {
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png"
        ]
      },
      "sync_mode": {
        "type": "boolean"
      },
      "safety_tolerance": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5"
        ]
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "image_size": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "height": {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 14142
              },
              "width": {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 14142
              }
            }
          },
          {
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9"
            ],
            "type": "string"
          }
        ]
      }
    },
    "required": [
      "prompt"
    ],
    "type": "object"
  },
  "fal-ai/flux-2-pro/edit": {
    "properties": {
      "prompt": {
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png"
        ]
      },
      "sync_mode": {
        "type": "boolean"
      },
      "safety_tolerance": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5"
        ]
      },
      "image_urls": {
        "items": {
          "type": "string"
        },
        "type": "array"
      },
      "image_size": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "height": {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 14142
              },
              "width": {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 14142
              }
            }
          },
          {
            "enum": [
              "auto",
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9"
            ],
            "type": "string"
          }
        ]
      },
      "seed": {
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
    "required": [
      "prompt",
      "image_urls"
    ],
    "type": "object"
  },
  "fal-ai/flux/schnell": {
    "properties": {
      "image_size": {
        "anyOf": [
          {
            "properties": {
              "height": {
                "exclusiveMinimum": 0,
                "type": "integer",
                "maximum": 14142
              },
              "width": {
                "exclusiveMinimum": 0,
                "type": "integer",
                "maximum": 14142
              }
            },
            "type": "object"
          },
          {
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9"
            ],
            "type": "string"
          }
        ]
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "type": "string"
      },
      "output_format": {
        "enum": [
          "jpeg",
          "png"
        ],
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "num_inference_steps": {
        "type": "integer",
        "maximum": 12,
        "minimum": 1
      },
      "sync_mode": {
        "type": "boolean"
      },
      "num_images": {
        "type": "integer",
        "maximum": 4,
        "minimum": 1
      },
      "acceleration": {
        "enum": [
          "none",
          "regular",
          "high"
        ],
        "type": "string"
      },
      "guidance_scale": {
        "type": "number",
        "maximum": 20,
        "minimum": 1
      }
    },
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  "fal-ai/kling-video/o3/standard/image-to-video": {
    "type": "object",
    "properties": {
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string",
            "maxLength": 2500
          },
          {
            "type": "null"
          }
        ]
      },
      "image_url": {
        "type": "string"
      },
      "generate_audio": {
        "type": "boolean"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "multi_prompt": {
        "anyOf": [
          {
            "items": {
              "type": "object",
              "properties": {
                "prompt": {
                  "type": "string"
                },
                "duration": {
                  "enum": [
                    "1",
                    "2",
                    "3",
                    "4",
                    "5",
                    "6",
                    "7",
                    "8",
                    "9",
                    "10",
                    "11",
                    "12",
                    "13",
                    "14",
                    "15"
                  ],
                  "type": "string"
                }
              },
              "required": [
                "prompt"
              ]
            },
            "type": "array"
          },
          {
            "type": "null"
          }
        ]
      },
      "shot_type": {
        "enum": [
          "customize",
          "intelligent"
        ],
        "type": "string"
      },
      "duration": {
        "enum": [
          "3",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15"
        ],
        "type": "string"
      }
    },
    "required": [
      "image_url"
    ]
  },
  "fal-ai/kling-video/o3/standard/reference-to-video": {
    "type": "object",
    "properties": {
      "image_urls": {
        "anyOf": [
          {
            "items": {
              "type": "string"
            },
            "type": "array"
          },
          {
            "type": "null"
          }
        ]
      },
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string",
            "maxLength": 2500
          },
          {
            "type": "null"
          }
        ]
      },
      "generate_audio": {
        "type": "boolean"
      },
      "start_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "multi_prompt": {
        "anyOf": [
          {
            "items": {
              "type": "object",
              "properties": {
                "prompt": {
                  "type": "string"
                },
                "duration": {
                  "enum": [
                    "1",
                    "2",
                    "3",
                    "4",
                    "5",
                    "6",
                    "7",
                    "8",
                    "9",
                    "10",
                    "11",
                    "12",
                    "13",
                    "14",
                    "15"
                  ],
                  "type": "string"
                }
              },
              "required": [
                "prompt"
              ]
            },
            "type": "array"
          },
          {
            "type": "null"
          }
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "elements": {
        "anyOf": [
          {
            "items": {
              "type": "object",
              "properties": {
                "reference_image_urls": {
                  "anyOf": [
                    {
                      "items": {
                        "type": "string"
                      },
                      "type": "array"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "video_url": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "voice_id": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "frontal_image_url": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                }
              }
            },
            "type": "array"
          },
          {
            "type": "null"
          }
        ]
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16",
          "1:1"
        ],
        "type": "string"
      },
      "duration": {
        "enum": [
          "3",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15"
        ],
        "type": "string"
      },
      "shot_type": {
        "enum": [
          "customize",
          "intelligent"
        ],
        "type": "string"
      }
    }
  },
  "fal-ai/kling-video/o3/standard/text-to-video": {
    "type": "object",
    "properties": {
      "enable_safety_checker": {
        "type": "boolean"
      },
      "multi_prompt": {
        "anyOf": [
          {
            "items": {
              "type": "object",
              "properties": {
                "prompt": {
                  "type": "string"
                },
                "duration": {
                  "enum": [
                    "1",
                    "2",
                    "3",
                    "4",
                    "5",
                    "6",
                    "7",
                    "8",
                    "9",
                    "10",
                    "11",
                    "12",
                    "13",
                    "14",
                    "15"
                  ],
                  "type": "string"
                }
              },
              "required": [
                "prompt"
              ]
            },
            "type": "array"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string",
            "maxLength": 2500
          },
          {
            "type": "null"
          }
        ]
      },
      "generate_audio": {
        "type": "boolean"
      },
      "duration": {
        "enum": [
          "3",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15"
        ],
        "type": "string"
      },
      "shot_type": {
        "enum": [
          "customize",
          "intelligent"
        ],
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16",
          "1:1"
        ],
        "type": "string"
      }
    }
  },
  "fal-ai/nano-banana-2": {
    "properties": {
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "enable_web_search": {
        "type": "boolean"
      },
      "limit_generations": {
        "type": "boolean"
      },
      "safety_tolerance": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ]
      },
      "aspect_ratio": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "auto",
              "21:9",
              "16:9",
              "3:2",
              "4:3",
              "5:4",
              "1:1",
              "4:5",
              "3:4",
              "2:3",
              "9:16",
              "4:1",
              "1:4",
              "8:1",
              "1:8"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "num_images": {
        "minimum": 1,
        "type": "integer",
        "maximum": 4
      },
      "prompt": {
        "minLength": 3,
        "maxLength": 50000,
        "type": "string"
      },
      "thinking_level": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "minimal",
              "high"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "sync_mode": {
        "type": "boolean"
      },
      "system_prompt": {
        "type": "string",
        "maxLength": 50000
      },
      "resolution": {
        "type": "string",
        "enum": [
          "0.5K",
          "1K",
          "2K",
          "4K"
        ]
      }
    },
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  "fal-ai/nano-banana-2/edit": {
    "properties": {
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "enable_web_search": {
        "type": "boolean"
      },
      "aspect_ratio": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "auto",
              "21:9",
              "16:9",
              "3:2",
              "4:3",
              "5:4",
              "1:1",
              "4:5",
              "3:4",
              "2:3",
              "9:16",
              "4:1",
              "1:4",
              "8:1",
              "1:8"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "num_images": {
        "minimum": 1,
        "type": "integer",
        "maximum": 4
      },
      "audio_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "system_prompt": {
        "type": "string",
        "maxLength": 50000
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "image_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "pdf_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "video_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "safety_tolerance": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ]
      },
      "limit_generations": {
        "type": "boolean"
      },
      "prompt": {
        "minLength": 3,
        "maxLength": 50000,
        "type": "string"
      },
      "thinking_level": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "minimal",
              "high"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "resolution": {
        "type": "string",
        "enum": [
          "0.5K",
          "1K",
          "2K",
          "4K"
        ]
      },
      "sync_mode": {
        "type": "boolean"
      }
    },
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  "fal-ai/nano-banana-pro": {
    "type": "object",
    "properties": {
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "type": "string",
        "maxLength": 50000,
        "minLength": 3
      },
      "resolution": {
        "type": "string",
        "enum": [
          "1K",
          "2K",
          "4K"
        ]
      },
      "enable_web_search": {
        "type": "boolean"
      },
      "num_images": {
        "type": "integer",
        "maximum": 4,
        "minimum": 1
      },
      "system_prompt": {
        "type": "string",
        "maxLength": 50000
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "sync_mode": {
        "type": "boolean"
      },
      "aspect_ratio": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "auto",
              "21:9",
              "16:9",
              "3:2",
              "4:3",
              "5:4",
              "1:1",
              "4:5",
              "3:4",
              "2:3",
              "9:16"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "limit_generations": {
        "type": "boolean"
      },
      "safety_tolerance": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ]
      }
    },
    "required": [
      "prompt"
    ]
  },
  "fal-ai/nano-banana-pro/edit": {
    "type": "object",
    "properties": {
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "type": "string",
        "maxLength": 50000,
        "minLength": 3
      },
      "resolution": {
        "type": "string",
        "enum": [
          "1K",
          "2K",
          "4K"
        ]
      },
      "enable_web_search": {
        "type": "boolean"
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "system_prompt": {
        "type": "string",
        "maxLength": 50000
      },
      "num_images": {
        "type": "integer",
        "maximum": 4,
        "minimum": 1
      },
      "sync_mode": {
        "type": "boolean"
      },
      "aspect_ratio": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "auto",
              "21:9",
              "16:9",
              "3:2",
              "4:3",
              "5:4",
              "1:1",
              "4:5",
              "3:4",
              "2:3",
              "9:16"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "image_urls": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "limit_generations": {
        "type": "boolean"
      },
      "safety_tolerance": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ]
      }
    },
    "required": [
      "prompt",
      "image_urls"
    ]
  },
  // Reverified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/fast/api
  "fal-ai/veo3.1/fast": {
    "properties": {
      "prompt": {
        "maxLength": 20000,
        "type": "string"
      },
      "generate_audio": {
        "type": "boolean"
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "safety_tolerance": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6"
        ]
      },
      "aspect_ratio": {
        "type": "string",
        "enum": [
          "16:9",
          "9:16"
        ]
      },
      "resolution": {
        "type": "string",
        "enum": [
          "720p",
          "1080p",
          "4k"
        ]
      },
      "auto_fix": {
        "type": "boolean"
      },
      "negative_prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "string",
        "enum": [
          "4s",
          "6s",
          "8s"
        ]
      }
    },
    "required": [
      "prompt"
    ],
    "type": "object"
  },
  "fal-ai/wan/v2.2-a14b/text-to-video": {
    "type": "object",
    "properties": {
      "enable_prompt_expansion": {
        "type": "boolean"
      },
      "frames_per_second": {
        "anyOf": [
          {
            "maximum": 60,
            "type": "integer",
            "minimum": 4
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "type": "string"
      },
      "interpolator_model": {
        "enum": [
          "none",
          "film",
          "rife"
        ],
        "type": "string"
      },
      "num_frames": {
        "type": "integer",
        "minimum": 17,
        "maximum": 161
      },
      "negative_prompt": {
        "type": "string"
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "acceleration": {
        "enum": [
          "none",
          "regular"
        ],
        "type": "string"
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "video_quality": {
        "enum": [
          "low",
          "medium",
          "high",
          "maximum"
        ],
        "type": "string"
      },
      "num_inference_steps": {
        "maximum": 40,
        "type": "integer",
        "minimum": 2
      },
      "resolution": {
        "enum": [
          "480p",
          "580p",
          "720p"
        ],
        "type": "string"
      },
      "video_write_mode": {
        "enum": [
          "fast",
          "balanced",
          "small"
        ],
        "type": "string"
      },
      "enable_output_safety_checker": {
        "type": "boolean"
      },
      "shift": {
        "maximum": 10,
        "type": "number",
        "minimum": 1
      },
      "num_interpolated_frames": {
        "maximum": 4,
        "type": "integer",
        "minimum": 0
      },
      "guidance_scale": {
        "maximum": 10,
        "type": "number",
        "minimum": 1
      },
      "guidance_scale_2": {
        "maximum": 10,
        "type": "number",
        "minimum": 1
      },
      "aspect_ratio": {
        "enum": [
          "16:9",
          "9:16",
          "1:1"
        ],
        "type": "string"
      },
      "adjust_fps_for_interpolation": {
        "type": "boolean"
      }
    },
    "required": [
      "prompt"
    ]
  },
  "minimax/h3/image-to-video": {
    "required": [
      "prompt"
    ],
    "properties": {
      "prompt": {
        "maxLength": 50000,
        "type": "string",
        "minLength": 1
      },
      "resolution": {
        "enum": [
          "480P",
          "768P",
          "2K",
          "4K"
        ],
        "type": "string"
      },
      "sync_mode": {
        "type": "boolean"
      },
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt_expansion_mode": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "integer",
        "maximum": 15,
        "minimum": 5
      },
      "target_audio_url": {
        "anyOf": [
          {
            "minLength": 1,
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "minimax/h3/reference-to-video": {
    "required": [
      "prompt"
    ],
    "properties": {
      "aspect_ratio": {
        "enum": [
          "adaptive",
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 50000,
        "type": "string",
        "minLength": 1
      },
      "resolution": {
        "enum": [
          "480P",
          "768P",
          "2K",
          "4K"
        ],
        "type": "string"
      },
      "sync_mode": {
        "type": "boolean"
      },
      "reference_audio_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3
      },
      "prompt_expansion_mode": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "integer",
        "maximum": 15,
        "minimum": 5
      },
      "reference_image_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 9
      },
      "reference_video_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "minimax/h3/text-to-video": {
    "required": [
      "prompt"
    ],
    "properties": {
      "aspect_ratio": {
        "enum": [
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ],
        "type": "string"
      },
      "prompt": {
        "maxLength": 50000,
        "type": "string",
        "minLength": 1
      },
      "resolution": {
        "enum": [
          "480P",
          "768P",
          "2K",
          "4K"
        ],
        "type": "string"
      },
      "sync_mode": {
        "type": "boolean"
      },
      "prompt_expansion_mode": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "duration": {
        "type": "integer",
        "maximum": 15,
        "minimum": 5
      },
      "target_audio_url": {
        "anyOf": [
          {
            "minLength": 1,
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "seed": {
        "anyOf": [
          {
            "type": "integer"
          },
          {
            "type": "null"
          }
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "mureka/api/generate/instrumental": {
    "properties": {
      "enable_safety_checker": {
        "type": "boolean"
      },
      "model": {
        "type": "string",
        "enum": [
          "mureka-7.6",
          "mureka-8",
          "mureka-9",
          "mureka-9.5"
        ]
      },
      "instrumental_id": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1,
            "maxLength": 1024
          },
          {
            "type": "null"
          }
        ]
      }
    },
    "type": "object"
  },
  "mureka/api/generate/song": {
    "properties": {
      "vocal_id": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1
          },
          {
            "type": "null"
          }
        ]
      },
      "melody_id": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1
          },
          {
            "type": "null"
          }
        ]
      },
      "lyrics": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1,
            "maxLength": 5000
          },
          {
            "type": "null"
          }
        ]
      },
      "reference_id": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1
          },
          {
            "type": "null"
          }
        ]
      },
      "gender": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "female",
              "male"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string",
            "minLength": 1,
            "maxLength": 2000
          },
          {
            "type": "null"
          }
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "model": {
        "type": "string",
        "enum": [
          "mureka-7.6",
          "mureka-o2",
          "mureka-8",
          "mureka-9",
          "mureka-9.5"
        ]
      },
      "styles": {
        "anyOf": [
          {
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "pop",
                "rock",
                "jazz",
                "r&b",
                "edm",
                "ambient",
                "folk",
                "latin",
                "k-pop",
                "j-pop",
                "house",
                "gospel",
                "lo-fi"
              ]
            },
            "minItems": 1
          },
          {
            "type": "null"
          }
        ]
      }
    },
    "type": "object"
  },
  "openai/gpt-image-2.5/flare/edit": {
    "required": [
      "prompt",
      "image_urls"
    ],
    "properties": {
      "background": {
        "type": "string",
        "enum": [
          "auto",
          "transparent",
          "opaque"
        ]
      },
      "mask_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "num_images": {
        "maximum": 10,
        "type": "integer",
        "minimum": 1
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "quality": {
        "type": "string",
        "enum": [
          "auto",
          "low",
          "medium",
          "high",
          "xhigh",
          "max"
        ]
      },
      "image_urls": {
        "type": "array",
        "maxItems": 16,
        "items": {
          "type": "string"
        }
      },
      "sync_mode": {
        "type": "boolean"
      },
      "output_compression": {
        "anyOf": [
          {
            "type": "integer",
            "minimum": 0,
            "maximum": 100
          },
          {
            "type": "null"
          }
        ]
      },
      "image_size": {
        "anyOf": [
          {
            "properties": {
              "width": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              },
              "height": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              }
            },
            "type": "object"
          },
          {
            "type": "string",
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto"
            ]
          }
        ]
      },
      "prompt": {
        "maxLength": 32000,
        "type": "string",
        "minLength": 1
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "openai/gpt-image-2.5/flare/text-to-image": {
    "required": [
      "prompt"
    ],
    "properties": {
      "background": {
        "type": "string",
        "enum": [
          "auto",
          "transparent",
          "opaque"
        ]
      },
      "num_images": {
        "maximum": 10,
        "type": "integer",
        "minimum": 1
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "quality": {
        "type": "string",
        "enum": [
          "auto",
          "low",
          "medium",
          "high",
          "xhigh",
          "max"
        ]
      },
      "output_compression": {
        "anyOf": [
          {
            "type": "integer",
            "minimum": 0,
            "maximum": 100
          },
          {
            "type": "null"
          }
        ]
      },
      "sync_mode": {
        "type": "boolean"
      },
      "image_size": {
        "anyOf": [
          {
            "properties": {
              "width": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              },
              "height": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              }
            },
            "type": "object"
          },
          {
            "type": "string",
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto"
            ]
          }
        ]
      },
      "prompt": {
        "maxLength": 32000,
        "type": "string",
        "minLength": 1
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "openai/gpt-image-2.5/sunburst/edit": {
    "required": [
      "prompt",
      "image_urls"
    ],
    "properties": {
      "background": {
        "type": "string",
        "enum": [
          "auto",
          "transparent",
          "opaque"
        ]
      },
      "mask_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "num_images": {
        "maximum": 10,
        "type": "integer",
        "minimum": 1
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "quality": {
        "type": "string",
        "enum": [
          "auto",
          "low",
          "medium",
          "high",
          "xhigh",
          "max"
        ]
      },
      "image_urls": {
        "type": "array",
        "maxItems": 16,
        "items": {
          "type": "string"
        }
      },
      "sync_mode": {
        "type": "boolean"
      },
      "output_compression": {
        "anyOf": [
          {
            "type": "integer",
            "minimum": 0,
            "maximum": 100
          },
          {
            "type": "null"
          }
        ]
      },
      "image_size": {
        "anyOf": [
          {
            "properties": {
              "width": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              },
              "height": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              }
            },
            "type": "object"
          },
          {
            "type": "string",
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto"
            ]
          }
        ]
      },
      "prompt": {
        "maxLength": 32000,
        "type": "string",
        "minLength": 1
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "openai/gpt-image-2.5/sunburst/text-to-image": {
    "required": [
      "prompt"
    ],
    "properties": {
      "background": {
        "type": "string",
        "enum": [
          "auto",
          "transparent",
          "opaque"
        ]
      },
      "num_images": {
        "maximum": 10,
        "type": "integer",
        "minimum": 1
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "quality": {
        "type": "string",
        "enum": [
          "auto",
          "low",
          "medium",
          "high",
          "xhigh",
          "max"
        ]
      },
      "output_compression": {
        "anyOf": [
          {
            "type": "integer",
            "minimum": 0,
            "maximum": 100
          },
          {
            "type": "null"
          }
        ]
      },
      "sync_mode": {
        "type": "boolean"
      },
      "image_size": {
        "anyOf": [
          {
            "properties": {
              "width": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              },
              "height": {
                "exclusiveMinimum": 0,
                "maximum": 14142,
                "type": "integer"
              }
            },
            "type": "object"
          },
          {
            "type": "string",
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto"
            ]
          }
        ]
      },
      "prompt": {
        "maxLength": 32000,
        "type": "string",
        "minLength": 1
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "openai/gpt-image-2": {
    "type": "object",
    "properties": {
      "prompt": {
        "type": "string",
        "maxLength": 32000,
        "minLength": 2
      },
      "image_size": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "height": {
                "type": "integer",
                "maximum": 14142,
                "exclusiveMinimum": 0
              },
              "width": {
                "type": "integer",
                "maximum": 14142,
                "exclusiveMinimum": 0
              }
            }
          },
          {
            "type": "string",
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto"
            ]
          }
        ]
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "quality": {
        "type": "string",
        "enum": [
          "auto",
          "low",
          "medium",
          "high"
        ]
      },
      "num_images": {
        "type": "integer",
        "maximum": 4,
        "minimum": 1
      },
      "sync_mode": {
        "type": "boolean"
      },
      "background": {
        "type": "string",
        "enum": [
          "auto",
          "transparent",
          "opaque"
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "required": [
      "prompt"
    ]
  },
  "openai/gpt-image-2/edit": {
    "type": "object",
    "properties": {
      "prompt": {
        "type": "string",
        "maxLength": 32000,
        "minLength": 2
      },
      "image_size": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "height": {
                "type": "integer",
                "maximum": 14142,
                "exclusiveMinimum": 0
              },
              "width": {
                "type": "integer",
                "maximum": 14142,
                "exclusiveMinimum": 0
              }
            }
          },
          {
            "type": "string",
            "enum": [
              "square_hd",
              "square",
              "portrait_4_3",
              "portrait_16_9",
              "landscape_4_3",
              "landscape_16_9",
              "auto"
            ]
          }
        ]
      },
      "output_format": {
        "type": "string",
        "enum": [
          "jpeg",
          "png",
          "webp"
        ]
      },
      "quality": {
        "type": "string",
        "enum": [
          "auto",
          "low",
          "medium",
          "high"
        ]
      },
      "mask_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "sync_mode": {
        "type": "boolean"
      },
      "num_images": {
        "type": "integer",
        "maximum": 4,
        "minimum": 1
      },
      "background": {
        "type": "string",
        "enum": [
          "auto",
          "transparent",
          "opaque"
        ]
      },
      "image_urls": {
        "type": "array",
        "maxItems": 16,
        "items": {
          "type": "string"
        }
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "required": [
      "prompt",
      "image_urls"
    ]
  },
  // HeyGen inputs from docs/evidence/fal-audio-heygen-20261026 (retrieved 2026-10-26).
  "heygen/heygen-voice": {
    "properties": {
      "voice": {
        "type": "string",
        "enum": [
          "Jonah",
          "Nadine",
          "Tabitha",
          "Soren",
          "Elowen",
          "Vincent",
          "Jocelyn",
          "Marielle",
          "Corinne",
          "Lucian",
          "Kieran",
          "Hugh",
          "Noelle",
          "Bram",
          "Ewan",
          "Iona",
          "Cecily",
          "Simon",
          "Weston",
          "Felicity",
          "Gareth",
          "Rory",
          "Meredith",
          "Sabrina"
        ]
      },
      "expressiveness_boost": {
        "minimum": 0,
        "type": "number",
        "maximum": 1
      },
      "text": {
        "minLength": 1,
        "type": "string",
        "maxLength": 5000
      },
      "language": {
        "anyOf": [
          {
            "type": "string",
            "enum": [
              "ar",
              "be",
              "bg",
              "ca",
              "cs",
              "da",
              "de",
              "el",
              "en",
              "es",
              "fa",
              "fi",
              "fr",
              "he",
              "hi",
              "hr",
              "hu",
              "id",
              "it",
              "ja",
              "ko",
              "mk",
              "ms",
              "nl",
              "pl",
              "pt",
              "ro",
              "ru",
              "sk",
              "sl",
              "sr",
              "sv",
              "ta",
              "th",
              "tl",
              "tr",
              "uk",
              "vi",
              "zh"
            ]
          },
          {
            "type": "null"
          }
        ]
      },
      "reference_audio_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "required": [
      "text"
    ],
    "type": "object"
  },
  "heygen/heygen-video/text-to-video": {
    "required": [
      "prompt"
    ],
    "properties": {
      "duration": {
        "maximum": 15,
        "minimum": 5,
        "type": "integer"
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
        ]
      },
      "prompt_enhancement": {
        "type": "string",
        "enum": [
          "turbo",
          "quality",
          "ultraquality",
          "disabled"
        ]
      },
      "aspect_ratio": {
        "type": "string",
        "enum": [
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ]
      },
      "prompt": {
        "maxLength": 32000,
        "type": "string",
        "minLength": 1
      },
      "resolution": {
        "type": "string",
        "enum": [
          "480p",
          "768p",
          "1080p",
          "2k"
        ]
      },
      "enable_safety_checker": {
        "type": "boolean"
      }
    },
    "type": "object"
  },
  "heygen/heygen-video/image-to-video": {
    "required": [
      "prompt",
      "image_url"
    ],
    "properties": {
      "duration": {
        "maximum": 15,
        "minimum": 5,
        "type": "integer"
      },
      "image_url": {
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
        ]
      },
      "resolution": {
        "type": "string",
        "enum": [
          "480p",
          "768p",
          "1080p",
          "2k"
        ]
      },
      "prompt": {
        "maxLength": 32000,
        "type": "string",
        "minLength": 1
      },
      "enable_safety_checker": {
        "type": "boolean"
      },
      "prompt_enhancement": {
        "type": "string",
        "enum": [
          "turbo",
          "quality",
          "ultraquality",
          "disabled"
        ]
      }
    },
    "type": "object"
  }
};
