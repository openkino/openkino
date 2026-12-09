/** GET-only fal OpenAPI snapshots: docs/evidence/fal-models-20261029/video-gen. */
export const falV7VideoGenSchemas = {
  "bytedance/omnihuman/v2": {
    "required": [
      "image_url",
      "audio_url"
    ],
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
        ],
        "description": "Optional text prompt for precise control of the scene, movements and camera. Supported languages: Chinese, English, Japanese, Korean, Spanish (Mexican) and Indonesian."
      },
      "audio_url": {
        "description": "The URL of the audio file to generate the video. Format: wav or mp3. Max size: 15 MB. Duration between 4 and 300 seconds.",
        "type": "string"
      },
      "image_url": {
        "description": "The URL of the image used to generate the video. Format: jpeg, png, webp, bmp, tiff, gif, heic or heif. Max size: 30 MB. Aspect ratio (width/height) between 0.4 and 2.5; width and height between 300 and 6000 pixels.",
        "type": "string"
      }
    }
  },
  "bytedance/seedance-2.0/fast/image-to-video": {
    "type": "object",
    "required": [
      "prompt",
      "image_url"
    ],
    "properties": {
      "prompt": {
        "type": "string",
        "description": "The text prompt describing the desired motion and action for the video."
      },
      "resolution": {
        "enum": [
          "480p",
          "720p"
        ],
        "type": "string",
        "default": "720p",
        "description": "Video resolution - 480p for faster generation, 720p for balance."
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string",
        "default": "auto",
        "description": "'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265."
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
          "15"
        ],
        "type": "string",
        "default": "auto",
        "description": "Duration of the video in seconds. Supports 4 to 15 seconds, or auto to let the model decide based on the prompt."
      },
      "generate_audio": {
        "default": true,
        "type": "boolean",
        "description": "Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not."
      },
      "bitrate_mode": {
        "enum": [
          "standard",
          "high"
        ],
        "type": "string",
        "default": "standard",
        "description": "Output bitrate mode. 'high' requests a higher-quality, larger-file encode from the model; 'standard' uses the default bitrate."
      },
      "image_url": {
        "type": "string",
        "description": "The URL of the starting frame image to animate. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB."
      },
      "end_user_id": {
        "description": "The unique user ID of the end user.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "end_image_url": {
        "description": "The URL of the image to use as the last frame of the video. When provided, the generated video will transition from the starting image to this ending image. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB.",
        "anyOf": [
          {
            "type": "string"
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
        "type": "string",
        "default": "auto",
        "description": "The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to infer from the input image."
      }
    }
  },
  "bytedance/seedance-2.0/fast/reference-to-video": {
    "type": "object",
    "required": [
      "prompt"
    ],
    "properties": {
      "prompt": {
        "type": "string",
        "description": "The text prompt used to generate the video."
      },
      "resolution": {
        "enum": [
          "480p",
          "720p"
        ],
        "type": "string",
        "default": "720p",
        "description": "Video resolution - 480p for faster generation, 720p for balance."
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string",
        "default": "auto",
        "description": "'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265."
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
          "15"
        ],
        "type": "string",
        "default": "auto",
        "description": "Duration of the video in seconds. Supports 4 to 15 seconds, or auto to let the model decide based on the prompt."
      },
      "generate_audio": {
        "default": true,
        "type": "boolean",
        "description": "Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not."
      },
      "bitrate_mode": {
        "enum": [
          "standard",
          "high"
        ],
        "type": "string",
        "default": "standard",
        "description": "Output bitrate mode. 'high' requests a higher-quality, larger-file encode from the model; 'standard' uses the default bitrate."
      },
      "video_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3,
        "description": "Reference videos to guide video generation. Refer to them in the prompt as @Video1, @Video2, etc. Supported formats: MP4, MOV. Up to 3 videos, combined duration must be between 2 and 15 seconds, total size under 50 MB. Each video must be between ~480p (640x640) and ~720p (834x1112) in resolution."
      },
      "image_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 9,
        "description": "Reference images to guide video generation. Refer to them in the prompt as @Image1, @Image2, etc. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB per image. Up to 9 images. Total files across all modalities must not exceed 12."
      },
      "end_user_id": {
        "description": "The unique user ID of the end user.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "audio_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3,
        "description": "Reference audio to guide video generation. Refer to them in the prompt as @Audio1, @Audio2, etc. Supported formats: MP3, WAV. Up to 3 files, combined duration must not exceed 15 seconds. Max 15 MB per file. At least one reference image or video is required."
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
        "type": "string",
        "default": "auto",
        "description": "The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to let the model decide."
      }
    }
  },
  "bytedance/seedance-2.0/fast/text-to-video": {
    "type": "object",
    "required": [
      "prompt"
    ],
    "properties": {
      "prompt": {
        "type": "string",
        "description": "The text prompt used to generate the video"
      },
      "resolution": {
        "enum": [
          "480p",
          "720p"
        ],
        "type": "string",
        "default": "720p",
        "description": "Video resolution - 480p for faster generation, 720p for balance."
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string",
        "default": "auto",
        "description": "'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265."
      },
      "generate_audio": {
        "default": true,
        "type": "boolean",
        "description": "Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not."
      },
      "bitrate_mode": {
        "enum": [
          "standard",
          "high"
        ],
        "type": "string",
        "default": "standard",
        "description": "Output bitrate mode. 'high' requests a higher-quality, larger-file encode from the model; 'standard' uses the default bitrate."
      },
      "end_user_id": {
        "description": "The unique user ID of the end user.",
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
          "15"
        ],
        "type": "string",
        "default": "auto",
        "description": "Duration of the video in seconds. Supports 4 to 15 seconds, or auto to let the model decide based on the prompt."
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
        "type": "string",
        "default": "auto",
        "description": "The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to let the model decide."
      }
    }
  },
  "bytedance/seedance-2.0/mini/image-to-video": {
    "type": "object",
    "required": [
      "prompt",
      "image_url"
    ],
    "properties": {
      "prompt": {
        "type": "string",
        "description": "The text prompt describing the desired motion and action for the video."
      },
      "resolution": {
        "enum": [
          "480p",
          "720p"
        ],
        "type": "string",
        "default": "720p",
        "description": "Video resolution - 480p for faster generation, 720p for balance."
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string",
        "default": "auto",
        "description": "'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265."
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
          "15"
        ],
        "type": "string",
        "default": "auto",
        "description": "Duration of the video in seconds. Supports 4 to 15 seconds, or auto to let the model decide based on the prompt."
      },
      "generate_audio": {
        "default": true,
        "type": "boolean",
        "description": "Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not."
      },
      "image_url": {
        "type": "string",
        "description": "The URL of the starting frame image to animate. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB."
      },
      "end_user_id": {
        "description": "The unique user ID of the end user.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "end_image_url": {
        "description": "The URL of the image to use as the last frame of the video. When provided, the generated video will transition from the starting image to this ending image. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB.",
        "anyOf": [
          {
            "type": "string"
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
        "type": "string",
        "default": "auto",
        "description": "The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to infer from the input image."
      }
    }
  },
  "bytedance/seedance-2.0/mini/reference-to-video": {
    "type": "object",
    "required": [
      "prompt"
    ],
    "properties": {
      "prompt": {
        "type": "string",
        "description": "The text prompt used to generate the video."
      },
      "resolution": {
        "enum": [
          "480p",
          "720p"
        ],
        "type": "string",
        "default": "720p",
        "description": "Video resolution - 480p for faster generation, 720p for balance."
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string",
        "default": "auto",
        "description": "'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265."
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
          "15"
        ],
        "type": "string",
        "default": "auto",
        "description": "Duration of the video in seconds. Supports 4 to 15 seconds, or auto to let the model decide based on the prompt."
      },
      "generate_audio": {
        "default": true,
        "type": "boolean",
        "description": "Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not."
      },
      "video_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3,
        "description": "Reference videos to guide video generation. Refer to them in the prompt as @Video1, @Video2, etc. Supported formats: MP4, MOV. Up to 3 videos, combined duration must be between 2 and 15 seconds, total size under 50 MB. Each video must be between ~480p (640x640) and ~720p (834x1112) in resolution."
      },
      "image_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 9,
        "description": "Reference images to guide video generation. Refer to them in the prompt as @Image1, @Image2, etc. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB per image. Up to 9 images. Total files across all modalities must not exceed 12."
      },
      "end_user_id": {
        "description": "The unique user ID of the end user.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      },
      "audio_urls": {
        "items": {
          "type": "string"
        },
        "type": "array",
        "maxItems": 3,
        "description": "Reference audio to guide video generation. Refer to them in the prompt as @Audio1, @Audio2, etc. Supported formats: MP3, WAV. Up to 3 files, combined duration must not exceed 15 seconds. Max 15 MB per file. At least one reference image or video is required."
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
        "type": "string",
        "default": "auto",
        "description": "The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to let the model decide."
      }
    }
  },
  "bytedance/seedance-2.0/mini/text-to-video": {
    "type": "object",
    "required": [
      "prompt"
    ],
    "properties": {
      "prompt": {
        "type": "string",
        "description": "The text prompt used to generate the video"
      },
      "resolution": {
        "enum": [
          "480p",
          "720p"
        ],
        "type": "string",
        "default": "720p",
        "description": "Video resolution - 480p for faster generation, 720p for balance."
      },
      "codec": {
        "enum": [
          "auto",
          "H264",
          "H265"
        ],
        "type": "string",
        "default": "auto",
        "description": "'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265."
      },
      "end_user_id": {
        "description": "The unique user ID of the end user.",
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
        "default": true,
        "type": "boolean",
        "description": "Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not."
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
          "15"
        ],
        "type": "string",
        "default": "auto",
        "description": "Duration of the video in seconds. Supports 4 to 15 seconds, or auto to let the model decide based on the prompt."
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
        "type": "string",
        "default": "auto",
        "description": "The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to let the model decide."
      }
    }
  },
  "google/gemini-omni-flash/v1.1/edit": {
    "type": "object",
    "properties": {
      "prompt": {
        "maxLength": 20000,
        "type": "string",
        "description": "A simple instruction describing the edit."
      },
      "resolution": {
        "default": "720p",
        "type": "string",
        "description": "The resolution of the edited video.",
        "enum": [
          "360p",
          "720p",
          "1080p",
          "4k"
        ]
      },
      "video_url": {
        "type": "string",
        "description": "URL of the video to edit."
      }
    },
    "required": [
      "prompt",
      "video_url"
    ]
  },
  "google/gemini-omni-flash/v1.1/image-to-video": {
    "type": "object",
    "properties": {
      "image_url": {
        "type": "string",
        "description": "URL of the first frame to animate."
      },
      "prompt": {
        "maxLength": 20000,
        "type": "string",
        "description": "The text prompt describing how the first image should be animated or interpolated into the optional end image."
      },
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional URL of the end frame. When provided, the model interpolates between the two images in their listed order."
      },
      "aspect_ratio": {
        "default": "16:9",
        "type": "string",
        "description": "The aspect ratio of the generated video.",
        "enum": [
          "16:9",
          "9:16"
        ]
      },
      "resolution": {
        "default": "720p",
        "type": "string",
        "description": "The resolution of the generated video.",
        "enum": [
          "360p",
          "720p",
          "1080p",
          "4k"
        ]
      },
      "duration": {
        "default": 8,
        "maximum": 10,
        "minimum": 3,
        "type": "integer",
        "description": "The duration of the generated video, in seconds."
      }
    },
    "required": [
      "prompt",
      "image_url"
    ]
  },
  "google/gemini-omni-flash/v1.1/reference-to-video": {
    "type": "object",
    "properties": {
      "prompt": {
        "maxLength": 20000,
        "type": "string",
        "description": "The text prompt describing the video. Reference media is sent in list order before the prompt."
      },
      "image_urls": {
        "maxItems": 10,
        "type": "array",
        "items": {
          "type": "string"
        },
        "description": "URLs of reference images to incorporate into the video."
      },
      "resolution": {
        "default": "720p",
        "type": "string",
        "description": "The resolution of the generated video.",
        "enum": [
          "360p",
          "720p",
          "1080p",
          "4k"
        ]
      },
      "reference_video_urls": {
        "maxItems": 3,
        "type": "array",
        "items": {
          "type": "string"
        },
        "description": "URLs of up to three reference videos. Each video must be at most ten seconds long."
      },
      "aspect_ratio": {
        "default": "16:9",
        "type": "string",
        "description": "The aspect ratio of the generated video.",
        "enum": [
          "16:9",
          "9:16"
        ]
      },
      "duration": {
        "default": 8,
        "maximum": 10,
        "minimum": 3,
        "type": "integer",
        "description": "The duration of the generated video, in seconds."
      }
    },
    "required": [
      "prompt"
    ]
  },
  "google/gemini-omni-flash/v1.1/text-to-video": {
    "type": "object",
    "properties": {
      "prompt": {
        "maxLength": 20000,
        "type": "string",
        "description": "The text prompt describing the video you want to generate."
      },
      "resolution": {
        "default": "720p",
        "type": "string",
        "description": "The resolution of the generated video.",
        "enum": [
          "360p",
          "720p",
          "1080p",
          "4k"
        ]
      },
      "aspect_ratio": {
        "default": "16:9",
        "type": "string",
        "description": "The aspect ratio of the generated video.",
        "enum": [
          "16:9",
          "9:16"
        ]
      },
      "duration": {
        "default": 8,
        "maximum": 10,
        "minimum": 3,
        "type": "integer",
        "description": "The duration of the generated video, in seconds."
      }
    },
    "required": [
      "prompt"
    ]
  },
  "minimax/h3-max/extend-video": {
    "properties": {
      "reference_audio_urls": {
        "description": "Optional audio references for the continuation (2–15 seconds each, 15 seconds combined). The full extended video retains its original source soundtrack, and its ending still conditions the transition. These clips guide the newly generated audio instead of using that soundtrack as an audio reference. Assign each clip a role in the prompt, such as 'Audio 1 for the voice' and 'Audio 2 for background music'.",
        "maxItems": 3,
        "items": {
          "type": "string"
        },
        "type": "array"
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
        "default": "auto",
        "description": "Output aspect ratio. 'auto' follows the source video. Other values crop the video to fit the selected ratio.",
        "type": "string"
      },
      "resolution": {
        "enum": [
          "480P",
          "768P",
          "1080P",
          "2K"
        ],
        "default": "768P",
        "description": "Output video resolution.",
        "type": "string"
      },
      "video_url": {
        "minLength": 1,
        "description": "URL of the video to extend. Must be 1.625 s to 60 s long, up to 50 MB, aspect ratio between 0.4 and 2.5.",
        "type": "string"
      },
      "duration": {
        "maximum": 15,
        "default": 5,
        "minimum": 0.71,
        "description": "Seconds of new footage to add. The continuation clip also includes 1.625 seconds from the source's ending and may be longer because of frame rounding.",
        "type": "number"
      },
      "output": {
        "enum": [
          "extended",
          "continuation"
        ],
        "default": "extended",
        "description": "'extended' returns the source and new footage as one video. 'continuation' returns a clip that starts with a 1.625-second repeat of the source's ending, then shows the new footage.",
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
        ],
        "description": "Seed for the continuation. Random when omitted."
      },
      "prompt": {
        "maxLength": 50000,
        "minLength": 1,
        "description": "What happens next. Describe the continuation, not the source.",
        "type": "string"
      },
      "enable_safety_checker": {
        "default": true,
        "description": "Moderate the source video and the prompt.",
        "type": "boolean"
      },
      "enable_prompt_expansion": {
        "default": true,
        "description": "Automatically enhance the prompt using the source video to help keep the continuation consistent. May increase processing time.",
        "type": "boolean"
      }
    },
    "description": "Extend a video with new footage based on a prompt.",
    "required": [
      "video_url",
      "prompt"
    ],
    "type": "object"
  },
  "minimax/h3-max/image-to-video": {
    "properties": {
      "enable_safety_checker": {
        "default": true,
        "description": "If set to true, the safety checker will be enabled.",
        "type": "boolean"
      },
      "target_audio_url": {
        "anyOf": [
          {
            "minLength": 1,
            "pattern": "\\S",
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional URL of an audio clip at least 2 seconds long (maximum 15 MB) to pin to the generated soundtrack. Longer clips are trimmed to the generated video's length, keeping the beginning. The original audio replaces the output soundtrack, padded with silence if shorter than the video, without changing playback speed. Exceptionally high sample rates may be resampled to 96 kHz. Accepts an HTTP(S) URL or a base64 data URI."
      },
      "resolution": {
        "enum": [
          "480P",
          "768P",
          "1080P"
        ],
        "default": "768P",
        "description": "The native generation resolution, or 1080P latent refinement from a native 768P source.",
        "type": "string"
      },
      "duration": {
        "maximum": 15,
        "default": 5,
        "minimum": 0.92,
        "description": "Video length in seconds. The output can run up to about 0.7 s longer than requested. Use at least 2 s with target_audio_url.",
        "type": "number"
      },
      "end_image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional URL of the image to use as the last frame. It may be provided alone for end-only keyframe generation; in that case the output canvas follows this image."
      },
      "image_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional URL of the image to use as the first frame. When provided, the output canvas follows this image. If only end_image_url is provided, the canvas follows that last frame instead. If both images are omitted, the request is handled as text-to-video (16:9 by default)."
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
        "description": "Random seed. A random seed is selected when omitted."
      },
      "prompt_expansion_mode": {
        "default": "balanced",
        "description": "How much effort to spend rewriting the prompt before generation. 'disabled' skips prompt expansion. 'balanced' returns in about a second. 'quality' spends up to ~30s on a richer prompt.",
        "type": "string"
      },
      "prompt": {
        "maxLength": 50000,
        "minLength": 1,
        "description": "Text prompt for video generation",
        "type": "string"
      },
      "sync_mode": {
        "default": false,
        "description": "Return the generated video as base64 instead of a CDN URL.",
        "type": "boolean"
      }
    },
    "required": [
      "prompt",
      "prompt_expansion_mode"
    ],
    "type": "object"
  },
  "minimax/h3-max/text-to-video": {
    "properties": {
      "prompt": {
        "maxLength": 50000,
        "minLength": 1,
        "description": "Text prompt for video generation",
        "type": "string"
      },
      "target_audio_url": {
        "anyOf": [
          {
            "minLength": 1,
            "pattern": "\\S",
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional URL of an audio clip at least 2 seconds long (maximum 15 MB) to pin to the generated soundtrack. Longer clips are trimmed to the generated video's length, keeping the beginning. The original audio replaces the output soundtrack, padded with silence if shorter than the video, without changing playback speed. Exceptionally high sample rates may be resampled to 96 kHz. Accepts an HTTP(S) URL or a base64 data URI."
      },
      "resolution": {
        "enum": [
          "480P",
          "768P",
          "1080P"
        ],
        "default": "768P",
        "description": "The native generation resolution, or 1080P latent refinement from a native 768P source.",
        "type": "string"
      },
      "aspect_ratio": {
        "enum": [
          "21:9",
          "16:9",
          "4:3",
          "1:1",
          "3:4",
          "9:16"
        ],
        "default": "16:9",
        "description": "The aspect ratio of the generated video.",
        "type": "string"
      },
      "duration": {
        "maximum": 15,
        "default": 5,
        "minimum": 0.92,
        "description": "Video length in seconds. The output can run up to about 0.7 s longer than requested. Use at least 2 s with target_audio_url.",
        "type": "number"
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
        "description": "Random seed. A random seed is selected when omitted."
      },
      "prompt_expansion_mode": {
        "default": "balanced",
        "description": "How much effort to spend rewriting the prompt before generation. 'disabled' skips prompt expansion. 'balanced' returns in about a second. 'quality' spends up to ~30s on a richer prompt.",
        "type": "string"
      },
      "enable_safety_checker": {
        "default": true,
        "description": "If set to true, the safety checker will be enabled.",
        "type": "boolean"
      },
      "sync_mode": {
        "default": false,
        "description": "Return the generated video as base64 instead of a CDN URL.",
        "type": "boolean"
      }
    },
    "description": "Public H3 Max input; Max Turbo keeps the shared Turbo input contract.",
    "required": [
      "prompt",
      "prompt_expansion_mode"
    ],
    "type": "object"
  },
  "google/gemini-omni-flash/v1.2/text-to-video": {"type":"object","required":["prompt"],"properties":{"prompt":{"type":"string","minLength":1},"duration":{"type":"integer","minimum":3,"maximum":15},"resolution":{"type":"string","enum":["360p","720p","1080p","4k"]},"aspect_ratio":{"type":"string","enum":["16:9","9:16"]}}},
  "google/gemini-omni-flash/v1.2/image-to-video": {"type":"object","required":["prompt","image_url"],"properties":{"prompt":{"type":"string","minLength":1},"image_url":{"type":"string"},"end_image_url":{"type":"string"},"duration":{"type":"integer","minimum":3,"maximum":15},"resolution":{"type":"string","enum":["360p","720p","1080p","4k"]},"aspect_ratio":{"type":"string","enum":["16:9","9:16"]}}},
  "google/gemini-omni-flash/v1.2/reference-to-video": {"type":"object","required":["prompt"],"properties":{"prompt":{"type":"string","minLength":1},"image_urls":{"type":"array","maxItems":6,"items":{"type":"string"}},"reference_video_urls":{"type":"array","maxItems":3,"items":{"type":"string"}},"duration":{"type":"integer","minimum":3,"maximum":15},"resolution":{"type":"string","enum":["360p","720p","1080p","4k"]},"aspect_ratio":{"type":"string","enum":["16:9","9:16"]}}}
,
  "alibaba/wan-3.0/text-to-video": {"type":"object","properties":{"resolution":{"type":"string","description":"Output video resolution tier.","default":"1080p","enum":["480p","720p","1080p"]},"enable_thinking":{"type":"boolean","description":"Enable enhanced reasoning before generation.","default":false},"audio":{"type":"boolean","description":"Include generated audio.","default":true},"aspect_ratio":{"type":"string","description":"Output aspect ratio, or adaptive selection.","default":"adaptive","enum":["adaptive","16:9","4:3","1:1","3:4","9:16"]},"seed":{"anyOf":[{"maximum":2147483647,"type":"integer","minimum":0},{"type":"null"}]},"prompt":{"type":"string","description":"Text prompt for the generated video.","maxLength":20000,"minLength":1},"enable_prompt_expansion":{"type":"boolean","description":"Enable intelligent prompt rewriting. Disabling it can save roughly 20-60 seconds of latency but is likely to degrade generation quality.","default":true},"enable_safety_checker":{"type":"boolean","description":"Enable content moderation for input and output. Disabling it requires account authorization; unauthorized requests are always checked.","default":true},"duration":{"description":"Output duration in seconds. Set to null for smart duration, which lets the model pick a length from the prompt and reference media.","anyOf":[{"maximum":30,"type":"integer","minimum":2},{"type":"null"}],"default":5}},"required":["prompt"]},
  "alibaba/wan-3.0/image-to-video": {"type":"object","properties":{"resolution":{"type":"string","description":"Output video resolution tier.","default":"1080p","enum":["480p","720p","1080p"]},"audio":{"type":"boolean","description":"Include generated audio.","default":true},"enable_thinking":{"type":"boolean","description":"Enable enhanced reasoning before generation.","default":false},"start_image_url":{"type":"string","description":"First frame of the generated video."},"aspect_ratio":{"type":"string","description":"Output aspect ratio, or adaptive selection.","default":"adaptive","enum":["adaptive","16:9","4:3","1:1","3:4","9:16"]},"seed":{"anyOf":[{"maximum":2147483647,"type":"integer","minimum":0},{"type":"null"}]},"prompt":{"description":"Text prompt describing the motion to generate.","anyOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"enable_prompt_expansion":{"type":"boolean","description":"Enable intelligent prompt rewriting. Disabling it can save roughly 20-60 seconds of latency but is likely to degrade generation quality.","default":true},"enable_safety_checker":{"type":"boolean","description":"Enable content moderation for input and output. Disabling it requires account authorization; unauthorized requests are always checked.","default":true},"duration":{"description":"Output duration in seconds. Set to null for smart duration, which lets the model pick a length from the prompt and reference media.","anyOf":[{"maximum":30,"type":"integer","minimum":2},{"type":"null"}],"default":5},"end_image_url":{"description":"Last frame of the generated video. Requires start_image_url.","anyOf":[{"type":"string"},{"type":"null"}]}},"required":["start_image_url"]},
  "alibaba/wan-3.0/reference-to-video": {"type":"object","properties":{"reference_image_urls":{"maxItems":10,"type":"array","description":"Up to 10 reference image URLs.","items":{"type":"string"}},"duration":{"description":"Output duration in seconds. Set to null for smart duration, which lets the model pick a length from the prompt and reference media.","anyOf":[{"maximum":30,"type":"integer","minimum":2},{"type":"null"}],"default":5},"resolution":{"type":"string","description":"Output video resolution tier.","default":"1080p","enum":["480p","720p","1080p"]},"audio":{"type":"boolean","description":"Include generated audio.","default":true},"enable_thinking":{"type":"boolean","description":"Enable enhanced reasoning before generation.","default":false},"aspect_ratio":{"type":"string","description":"Output aspect ratio, or adaptive selection.","default":"adaptive","enum":["adaptive","16:9","4:3","1:1","3:4","9:16"]},"web_url":{"description":"Public webpage URL to base the video on. Requires enable_thinking=true. Only pages that do not require login can be read.","anyOf":[{"type":"string"},{"type":"null"}]},"seed":{"anyOf":[{"maximum":2147483647,"type":"integer","minimum":0},{"type":"null"}]},"file_url":{"description":"Document URL to base the video on. Requires enable_thinking=true.","anyOf":[{"type":"string"},{"type":"null"}]},"prompt":{"description":"Text prompt directing how the reference media is used. Reference media can be addressed positionally, e.g. 'the subject in Image 1 walks past Video 1'.","anyOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"enable_prompt_expansion":{"type":"boolean","description":"Enable intelligent prompt rewriting. Disabling it can save roughly 20-60 seconds of latency but is likely to degrade generation quality.","default":true},"enable_safety_checker":{"type":"boolean","description":"Enable content moderation for input and output. Disabling it requires account authorization; unauthorized requests are always checked.","default":true},"reference_video_urls":{"maxItems":5,"type":"array","description":"Up to 5 reference video URLs totaling at most 15 seconds. Each clip must be at least 16 fps. Input video duration is billed in addition to output duration.","items":{"type":"string"}},"reference_audio_urls":{"maxItems":5,"type":"array","description":"Up to 5 reference audio URLs totaling at most 15 seconds.","items":{"type":"string"}}}},
  "bytedance/seedance-2.5/flash/text-to-video": {"required":["prompt"],"type":"object","properties":{"end_user_id":{"description":"The unique user ID of the end user.","anyOf":[{"type":"string"},{"type":"null"}]},"resolution":{"description":"Video resolution - 480p for faster generation, 720p for quality.","default":"720p","enum":["480p","720p"],"type":"string"},"aspect_ratio":{"default":"auto","enum":["auto","21:9","16:9","4:3","1:1","3:4","9:16"],"type":"string","description":"The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to let the model decide."},"generate_audio":{"description":"Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not.","default":true,"type":"boolean"},"duration":{"description":"Duration of the video in seconds. Supports 4 to 30 seconds, or auto to let the model decide based on the prompt.","default":"auto","enum":["auto","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21","22","23","24","25","26","27","28","29","30"],"type":"string"},"prompt":{"type":"string","description":"The text prompt used to generate the video"},"codec":{"description":"'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265.","default":"auto","enum":["auto","H264","H265"],"type":"string"},"bitrate_mode":{"description":"Output bitrate mode. 'high' requests a higher-quality, larger-file encode from the model; 'standard' uses the default bitrate.","default":"standard","enum":["standard","high"],"type":"string"}}},
  "bytedance/seedance-2.5/flash/image-to-video": {"required":["image_url"],"type":"object","properties":{"end_user_id":{"description":"The unique user ID of the end user.","anyOf":[{"type":"string"},{"type":"null"}]},"resolution":{"description":"Video resolution - 480p for faster generation, 720p for quality.","default":"720p","enum":["480p","720p"],"type":"string"},"end_image_url":{"description":"The URL of the image to use as the last frame of the video. When provided, the generated video will transition from the starting image to this ending image. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB.","anyOf":[{"type":"string"},{"type":"null"}]},"aspect_ratio":{"default":"auto","type":"string","const":"auto","description":"The aspect ratio of the generated video. Always \"auto\" for image-to-video"},"generate_audio":{"description":"Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not.","default":true,"type":"boolean"},"duration":{"description":"Duration of the video in seconds. Supports 4 to 30 seconds, or auto to let the model decide based on the prompt.","default":"auto","enum":["auto","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21","22","23","24","25","26","27","28","29","30"],"type":"string"},"prompt":{"description":"The text prompt describing the desired motion and action for the video.","anyOf":[{"type":"string"},{"type":"null"}]},"codec":{"description":"'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265.","default":"auto","enum":["auto","H264","H265"],"type":"string"},"bitrate_mode":{"description":"Output bitrate mode. 'high' requests a higher-quality, larger-file encode from the model; 'standard' uses the default bitrate.","default":"standard","enum":["standard","high"],"type":"string"},"image_url":{"type":"string","description":"The URL of the starting frame image to animate. Supported formats: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB."}}},
  "bytedance/seedance-2.5/flash/reference-to-video": {"type":"object","properties":{"end_user_id":{"description":"The unique user ID of the end user.","anyOf":[{"type":"string"},{"type":"null"}]},"resolution":{"description":"Video resolution - 480p for faster generation, 720p for quality.","default":"720p","enum":["480p","720p"],"type":"string"},"aspect_ratio":{"default":"auto","enum":["auto","21:9","16:9","4:3","1:1","3:4","9:16"],"type":"string","description":"The aspect ratio of the generated video. Use 16:9 for landscape, 9:16 for portrait/vertical, 1:1 for square, 21:9 for ultrawide cinematic, or auto to let the model decide."},"generate_audio":{"description":"Whether to generate synchronized audio for the video, including sound effects, ambient sounds, and lip-synced speech. The cost of video generation is the same regardless of whether audio is generated or not.","default":true,"type":"boolean"},"audio_urls":{"description":"Reference audio to guide video generation. Refer to them in the prompt as @Audio1, @Audio2, etc. Supported formats: MP3, WAV. Up to 5 files. Each file must be 1.8 to 30.2 seconds and no larger than 15 MB; combined duration must not exceed 30.2 seconds.","type":"array","items":{"_fal_ui_field":"audio","type":"string"}},"prompt":{"description":"The text prompt used to generate the video.","anyOf":[{"type":"string"},{"type":"null"}]},"seed":{"anyOf":[{"type":"integer"},{"type":"null"}],"description":"Random seed for reproducibility. Note that results may still vary slightly even with the same seed."},"video_urls":{"description":"Reference videos to guide video generation. Refer to them in the prompt as @Video1, @Video2, etc. Supported formats: MP4, MOV. Up to 5 videos. Each video must be 1.8 to 30.2 seconds and no larger than 200 MB; combined duration must not exceed 30.2 seconds. Dimensions must be 300 to 6,000 pixels per side, aspect ratio 0.4 to 2.5, and frame rate 24 to 60 FPS.","type":"array","items":{"_fal_ui_field":"video","type":"string"}},"codec":{"description":"'auto' retains default video codec behaviour; 'H264' uses H.264; 'H265' uses H.265.","default":"auto","enum":["auto","H264","H265"],"type":"string"},"bitrate_mode":{"description":"Output bitrate mode. 'high' requests a higher-quality, larger-file encode from the model; 'standard' uses the default bitrate.","default":"standard","enum":["standard","high"],"type":"string"},"task":{"description":"The type of video generation task. Reference uses the supplied media as guidance. Editing modifies a reference video and automatically coerces aspect_ratio and duration to auto. Extension continues a reference video and automatically coerces aspect_ratio to auto. Auto leaves the task type unset so the model decides it from the prompt and references.","default":"reference","enum":["auto","reference","editing","extension"],"type":"string"},"image_urls":{"description":"Reference images to guide video generation. Refer to them in the prompt as @Image1, @Image2, etc. Supported formats: JPG, PNG, WebP, BMP, TIFF, GIF, HEIC, HEIF. Max 30 MB per image. Up to 10 images.","type":"array","items":{"type":"string"}},"duration":{"description":"Duration of the video in seconds. Supports 4 to 30 seconds, or auto to let the model decide based on the prompt.","default":"auto","enum":["auto","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21","22","23","24","25","26","27","28","29","30"],"type":"string"}}}
} as const;
