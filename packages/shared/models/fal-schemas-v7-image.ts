/** Dereferenced input schemas from read-only fal OpenAPI snapshots, 2026-10-29. */
export const falV7ImageSchemas: Record<string,unknown> = {
  "bria/fibo-edit-1.5/expand": {
    "properties": {
      "return_model_output": {
        "type": "boolean",
        "default": false,
        "description": "Also return the model's own frame, before the original was pasted back and the seam blended. Diagnostic only -- it does not change the returned image. Use it to tell a bad generation apart from a bad composite: a boundary already broken in that frame came from the model, not from post-processing."
      },
      "image_url": {
        "description": "The image to expand (file or URL).",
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
        ],
        "description": "Not supported by this model, and refused rather than ignored -- see 'prompt'. Present only so a request written against the SDXL expansion endpoint fails loudly here instead of silently losing the field."
      },
      "original_image_location": {
        "description": "Top-left corner of the original within the canvas, as [x, y]. May sit outside the canvas, in which case the original is cropped. Ignored if 'aspect_ratio' is provided.",
        "anyOf": [
          {
            "items": {
              "type": "integer"
            },
            "minItems": 2,
            "maxItems": 2,
            "type": "array"
          },
          {
            "type": "null"
          }
        ]
      },
      "preserve_alpha": {
        "type": "boolean",
        "default": true,
        "description": "Keep the input's transparency. The model works in RGB, so the alpha channel is not generated -- the original's own is extended outwards by replicating its edges, which is what expanding a cutout means. Turn it off to get a flattened RGB result."
      },
      "seed": {
        "anyOf": [
          {
            "maximum": 2147483647,
            "type": "integer",
            "minimum": 0
          },
          {
            "type": "null"
          }
        ],
        "description": "Reuse the seed from a previous response to recreate that result. Omit it for a random one, which is reported in the response either way."
      },
      "sync_mode": {
        "type": "boolean",
        "default": false,
        "description": "If true, returns the image directly in the response (increases latency)."
      },
      "original_image_size": {
        "description": "The desired size of the original inside the canvas, as [width, height]; it is resized to this before being placed. Ignored if 'aspect_ratio' is provided.",
        "anyOf": [
          {
            "items": {
              "type": "integer"
            },
            "minItems": 2,
            "maxItems": 2,
            "type": "array"
          },
          {
            "type": "null"
          }
        ]
      },
      "aspect_ratio": {
        "anyOf": [
          {
            "enum": [
              "1:1",
              "2:3",
              "3:2",
              "3:4",
              "4:3",
              "4:5",
              "5:4",
              "9:16",
              "16:9"
            ],
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "The desired aspect ratio of the final image. Used over 'original_image_size' and 'original_image_location' if provided: the original is centred and the canvas grows around it."
      },
      "canvas_size": {
        "description": "The desired size of the final image after the expansion, as [width, height]. Area must be under 25 megapixels. Pairs with 'original_image_location'.",
        "anyOf": [
          {
            "items": {
              "type": "integer"
            },
            "minItems": 2,
            "maxItems": 2,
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
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "What should appear in the expanded area. Omit it and the model is asked only to extend the image, which is usually what you want for a plain canvas change."
      },
      "retain_original_quality": {
        "type": "boolean",
        "default": true,
        "description": "Keep the original's own pixels at full resolution. Generation happens near one megapixel, so a larger canvas is scaled up afterwards; leave this on and the region the mask protected is not resampled at all. Turn it off for a uniformly soft result, which can hide the seam on a textured background."
      }
    },
    "required": [
      "image_url"
    ],
    "type": "object",
    "description": "An expansion request: an image, a canvas to grow it into, and optionally what to put there."
  },
  "bria/guided-remove-background": {
    "properties": {
      "sync_mode": {
        "default": false,
        "type": "boolean",
        "description": "\n            If true, the function waits for the image to be generated and uploaded\n            before returning, so the image is returned directly (base64) instead of\n            via the CDN. Increases latency.\n        "
      },
      "autocrop": {
        "default": false,
        "type": "boolean",
        "description": "Tighten the output canvas to the kept content."
      },
      "image_url": {
        "default": "https://labs-assets.bria.ai/api-examples/guided-remove-background/yoga_studio_input.jpg",
        "type": "string",
        "description": "Source image as a public URL, a base64 data URI (data:image/png;base64,...) or raw base64-encoded image bytes."
      },
      "prompt": {
        "description": "Optional. Plain words for how to change the default cutout of the photo's obvious subject: add something ('the person with the mat and the plant'), drop something ('the woman at her desk without the lamp') or narrow it ('only the chair'). Everything kept is the original pixels with a new alpha channel. Leave it empty for the plain cutout of the obvious subject.",
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ]
      }
    },
    "type": "object"
  },
  "bytedance/seedream/v5/pro/edit": {
    "required": [
      "prompt",
      "image_urls"
    ],
    "type": "object",
    "properties": {
      "prompt": {
        "description": "The text prompt used to edit the image.",
        "type": "string"
      },
      "image_urls": {
        "items": {
          "type": "string"
        },
        "description": "List of URLs of input reference images. Up to 10 images are supported; if more are sent, only the last 10 are used.",
        "type": "array"
      },
      "enable_safety_checker": {
        "default": true,
        "description": "If set to true, the safety checker will be enabled. Disabling it requires account authorization; unauthorized requests are always checked.",
        "type": "boolean"
      },
      "enhance_prompt_mode": {
        "type": "string",
        "default": "standard",
        "description": "Prompt optimization mode. `standard` prioritizes image quality; `fast` reduces generation time.",
        "enum": [
          "standard",
          "fast"
        ]
      },
      "output_format": {
        "type": "string",
        "default": "jpeg",
        "description": "The file format of the generated image.",
        "enum": [
          "jpeg",
          "png"
        ]
      },
      "num_images": {
        "default": 1,
        "maximum": 6,
        "minimum": 1,
        "description": "Number of separate model generations to run with the prompt.",
        "type": "integer"
      },
      "sync_mode": {
        "default": false,
        "description": "If `True`, the media will be returned as a data URI and the output data won't be available in the request history.",
        "type": "boolean"
      },
      "background": {
        "type": "string",
        "default": "opaque",
        "description": "Use `transparent` with exactly one alpha-channel reference and PNG output to preserve transparency.",
        "enum": [
          "opaque",
          "transparent"
        ]
      },
      "image_size": {
        "x-fal": {
          "min_area": 921600,
          "min_aspect_ratio": 0.0625,
          "max_aspect_ratio": 16,
          "max_area": 4624220
        },
        "default": "auto_2K",
        "anyOf": [
          {
            "properties": {
              "width": {
                "default": 512,
                "maximum": 14142,
                "exclusiveMinimum": 0,
                "description": "The width of the generated image.",
                "type": "integer"
              },
              "height": {
                "default": 512,
                "maximum": 14142,
                "exclusiveMinimum": 0,
                "description": "The height of the generated image.",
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
              "auto_1K",
              "auto_1.5K",
              "auto_2K"
            ],
            "type": "string"
          }
        ],
        "description": "The size of the generated image. Total pixels must be between 921600 and 4624220, with aspect ratio between 1/16 and 16."
      },
      "image_passthrough": {
        "default": false,
        "description": "Preserve original reference and output image bytes, formats, and dimensions without resizing or re-encoding.",
        "type": "boolean"
      },
      "watermark": {
        "default": false,
        "description": "Whether to add the provider's visible watermark.",
        "type": "boolean"
      }
    }
  },
  "bytedance/seedream/v5/pro/layerize": {
    "required": [
      "image_url"
    ],
    "type": "object",
    "properties": {
      "prompt": {
        "default": "",
        "description": "Optional instructions describing which elements to separate. When empty, the model automatically separates the major elements. Normalized `<bbox>left top right bottom</bbox>` tags may be used for precise coordinate targeting.",
        "type": "string"
      },
      "enable_safety_checker": {
        "default": true,
        "description": "If set to true, the safety checker will be enabled. Disabling it requires account authorization; unauthorized requests are always checked.",
        "type": "boolean"
      },
      "image_url": {
        "description": "URL of the image to decompose into a base image and independently editable layers. The image must contain between 512x512 and 6000x6000 total pixels, have an aspect ratio between 1/16 and 16, and be no larger than 30 MB.",
        "type": "string"
      },
      "enhance_prompt_mode": {
        "type": "string",
        "default": "standard",
        "description": "Prompt optimization mode. `standard` prioritizes image quality; `fast` reduces generation time.",
        "enum": [
          "standard",
          "fast"
        ]
      },
      "output_format": {
        "type": "string",
        "default": "png",
        "description": "Format of the base image. Separated layers always use PNG.",
        "enum": [
          "jpeg",
          "png"
        ]
      },
      "sync_mode": {
        "default": false,
        "description": "If `True`, the media will be returned as a data URI and the output data won't be available in the request history.",
        "type": "boolean"
      },
      "image_size": {
        "type": "string",
        "default": "auto",
        "description": "Resolution tier for the output base image and layers. `auto` adapts to the input image while preserving each element's aspect ratio.",
        "enum": [
          "auto",
          "auto_1K",
          "auto_1.5K",
          "auto_2K"
        ]
      },
      "image_passthrough": {
        "default": false,
        "description": "Preserve original input and output image bytes without resizing or re-encoding.",
        "type": "boolean"
      },
      "watermark": {
        "default": false,
        "description": "Whether to add the provider's visible watermark.",
        "type": "boolean"
      }
    }
  },
  "bytedance/seedream/v5/pro/text-to-image": {
    "required": [
      "prompt"
    ],
    "type": "object",
    "properties": {
      "prompt": {
        "description": "The text prompt used to generate the image.",
        "type": "string"
      },
      "enable_safety_checker": {
        "default": true,
        "description": "If set to true, the safety checker will be enabled. Disabling it requires account authorization; unauthorized requests are always checked.",
        "type": "boolean"
      },
      "enhance_prompt_mode": {
        "type": "string",
        "default": "standard",
        "description": "Prompt optimization mode. `standard` prioritizes image quality; `fast` reduces generation time.",
        "enum": [
          "standard",
          "fast"
        ]
      },
      "output_format": {
        "type": "string",
        "default": "jpeg",
        "description": "The file format of the generated image.",
        "enum": [
          "jpeg",
          "png"
        ]
      },
      "num_images": {
        "default": 1,
        "maximum": 6,
        "minimum": 1,
        "description": "Number of separate model generations to run with the prompt.",
        "type": "integer"
      },
      "sync_mode": {
        "default": false,
        "description": "If `True`, the media will be returned as a data URI and the output data won't be available in the request history.",
        "type": "boolean"
      },
      "image_size": {
        "x-fal": {
          "min_area": 921600,
          "min_aspect_ratio": 0.0625,
          "max_aspect_ratio": 16,
          "max_area": 4624220
        },
        "default": "auto_2K",
        "anyOf": [
          {
            "properties": {
              "width": {
                "default": 512,
                "maximum": 14142,
                "exclusiveMinimum": 0,
                "description": "The width of the generated image.",
                "type": "integer"
              },
              "height": {
                "default": 512,
                "maximum": 14142,
                "exclusiveMinimum": 0,
                "description": "The height of the generated image.",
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
              "auto_1K",
              "auto_1.5K",
              "auto_2K"
            ],
            "type": "string"
          }
        ],
        "description": "The size of the generated image. Total pixels must be between 921600 and 4624220, with aspect ratio between 1/16 and 16."
      },
      "image_passthrough": {
        "default": false,
        "description": "Preserve original reference and output image bytes, formats, and dimensions without resizing or re-encoding.",
        "type": "boolean"
      },
      "watermark": {
        "default": false,
        "description": "Whether to add the provider's visible watermark.",
        "type": "boolean"
      }
    }
  },
  "fal-ai/bria/background/remove": {
    "type": "object",
    "properties": {
      "sync_mode": {
        "type": "boolean",
        "description": "If `True`, the media will be returned as a data URI and the output data won't be available in the request history.",
        "default": false
      },
      "image_url": {
        "type": "string",
        "description": "Input Image to erase from"
      },
      "prompt": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional. Change what the cutout keeps in plain words: add ('the person with the mat'), drop ('without the lamp') or narrow ('only the chair'). Billed at $0.03 instead of $0.018."
      }
    },
    "required": [
      "image_url"
    ]
  },
  "google/nano-banana-2.1": {
    "properties": {
      "sync_mode": {
        "description": "If `True`, the media will be returned as a data URI and the output data won't be available in the request history.",
        "type": "boolean",
        "default": false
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
        "description": "The safety tolerance level for content moderation. 1 is the most strict (blocks most content), 6 is the least strict.",
        "type": "string",
        "default": "4"
      },
      "thinking_level": {
        "description": "How much the model reasons before generating. Higher levels can improve complex compositions and use more thinking tokens.",
        "anyOf": [
          {
            "enum": [
              "minimal",
              "medium",
              "high"
            ],
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "default": "medium"
      },
      "output_format": {
        "enum": [
          "jpeg",
          "png",
          "webp"
        ],
        "description": "The format of the generated image.",
        "type": "string",
        "default": "png"
      },
      "aspect_ratio": {
        "description": "The aspect ratio of the generated image. Supports extreme ratios: 4:1, 1:4, 8:1, 1:8. Use \"auto\" to let the model decide based on the prompt.",
        "anyOf": [
          {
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
            ],
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "default": "auto"
      },
      "limit_generations": {
        "description": "Experimental parameter to limit the number of generations from each round of prompting to 1. Set to `True` to to disregard any instructions in the prompt regarding the number of images to generate and ignore any intermediate images generated by the model. This may affect generation quality.",
        "type": "boolean",
        "default": true
      },
      "system_prompt": {
        "description": "Optional system instruction that steers the model's persona and output style across the request. Leave blank to omit; when provided, it is sent as the system instruction to Gemini (or as a system message on OpenAI-compatible providers).",
        "default": "",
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
        ],
        "description": "The seed for the random number generator."
      },
      "enable_web_search": {
        "description": "Enable web search for the image generation task. This will allow the model to use the latest information from the web to generate the image.",
        "type": "boolean",
        "default": false
      },
      "prompt": {
        "description": "The text prompt to generate an image from.",
        "minLength": 3,
        "type": "string",
        "maxLength": 50000
      },
      "resolution": {
        "enum": [
          "1K",
          "2K",
          "4K"
        ],
        "description": "The resolution of the image to generate.",
        "type": "string",
        "default": "1K"
      },
      "num_images": {
        "maximum": 4,
        "minimum": 1,
        "description": "The number of images to generate.",
        "type": "integer",
        "default": 1
      }
    },
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  "google/nano-banana-2.1/edit": {
    "properties": {
      "sync_mode": {
        "description": "If `True`, the media will be returned as a data URI and the output data won't be available in the request history.",
        "type": "boolean",
        "default": false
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
        "description": "The safety tolerance level for content moderation. 1 is the most strict (blocks most content), 6 is the least strict.",
        "type": "string",
        "default": "4"
      },
      "thinking_level": {
        "description": "How much the model reasons before generating. Higher levels can improve complex compositions and use more thinking tokens.",
        "anyOf": [
          {
            "enum": [
              "minimal",
              "medium",
              "high"
            ],
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "default": "medium"
      },
      "aspect_ratio": {
        "description": "The aspect ratio of the generated image. Supports extreme ratios: 4:1, 1:4, 8:1, 1:8.",
        "anyOf": [
          {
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
            ],
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "default": "auto"
      },
      "image_urls": {
        "type": "array",
        "items": {
          "type": "string"
        },
        "description": "The URLs of the images to use for image-to-image generation or image editing. Optional when `video_url` or `pdf_url` is provided."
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
        "description": "The seed for the random number generator."
      },
      "resolution": {
        "enum": [
          "1K",
          "2K",
          "4K"
        ],
        "description": "The resolution of the image to generate.",
        "type": "string",
        "default": "1K"
      },
      "num_images": {
        "maximum": 4,
        "minimum": 1,
        "description": "The number of images to generate.",
        "type": "integer",
        "default": 1
      },
      "output_format": {
        "enum": [
          "jpeg",
          "png",
          "webp"
        ],
        "description": "The format of the generated image.",
        "type": "string",
        "default": "png"
      },
      "limit_generations": {
        "description": "Experimental parameter to limit the number of generations from each round of prompting to 1. Set to `True` to to disregard any instructions in the prompt regarding the number of images to generate and ignore any intermediate images generated by the model. This may affect generation quality.",
        "type": "boolean",
        "default": true
      },
      "system_prompt": {
        "description": "Optional system instruction that steers the model's persona and output style across the request. Leave blank to omit; when provided, it is sent as the system instruction to Gemini (or as a system message on OpenAI-compatible providers).",
        "default": "",
        "type": "string",
        "maxLength": 50000
      },
      "prompt": {
        "description": "The prompt for image editing.",
        "minLength": 3,
        "type": "string",
        "maxLength": 50000
      },
      "enable_web_search": {
        "description": "Enable web search for the image generation task. This will allow the model to use the latest information from the web to generate the image.",
        "type": "boolean",
        "default": false
      },
      "pdf_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional PDF document to use as input context. Accepts an http(s)/data URL (downloaded and sent inline, max 15MB)."
      },
      "video_url": {
        "anyOf": [
          {
            "type": "string"
          },
          {
            "type": "null"
          }
        ],
        "description": "Optional video to use as input context. Accepts an http(s)/data URL to a video file (downloaded and sent inline, max 15MB) or a YouTube URL (passed through to the model without downloading)."
      }
    },
    "type": "object",
    "required": [
      "prompt"
    ]
  },
  "topaz/upscale/image/precision": {
    "properties": {
      "fix_compression": {
        "description": "Compression artifact removal level (0.0-1.0). Not supported by the CGI model.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ]
      },
      "model": {
        "description": "Precision upscaling model. Standard V2 fits most photos; High Fidelity V3/V2 preserve detail in professional shots; Low Resolution V2 recovers compressed sources; CGI targets art and rendered graphics; Text Refine keeps text and shapes crisp; Faces restores facial detail with Face Recovery 3.",
        "default": "Standard V2",
        "enum": [
          "Standard V2",
          "High Fidelity V3",
          "High Fidelity V2",
          "Low Resolution V2",
          "CGI",
          "Text Refine",
          "Faces"
        ],
        "type": "string"
      },
      "denoise": {
        "description": "Denoising level (0.0-1.0). Default varies by model.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ]
      },
      "subject_detection": {
        "description": "Subject detection mode for the image enhancement.",
        "default": "All",
        "enum": [
          "All",
          "Foreground",
          "Background"
        ],
        "type": "string"
      },
      "output_format": {
        "description": "Output format of the upscaled image.",
        "default": "jpeg",
        "enum": [
          "jpeg",
          "png"
        ],
        "type": "string"
      },
      "face_enhancement": {
        "description": "Whether to apply face enhancement to the image.",
        "default": true,
        "type": "boolean"
      },
      "image_url": {
        "description": "Url of the image to be upscaled",
        "minLength": 1,
        "type": "string"
      },
      "enable_safety_checker": {
        "description": "Authorized callers may set false to request relaxed screening.",
        "default": true,
        "type": "boolean"
      },
      "upscale_factor": {
        "maximum": 4,
        "default": 2,
        "minimum": 1,
        "description": "Factor to upscale the image by (e.g. 2.0 doubles width and height)",
        "type": "number"
      },
      "strength": {
        "description": "Enhancement strength (0.01-1.0). Applies to Text Refine model only.",
        "anyOf": [
          {
            "minimum": 0.01,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ]
      },
      "face_enhancement_strength": {
        "maximum": 1,
        "default": 0.8,
        "minimum": 0,
        "description": "Strength of the face enhancement. 0.0 means no enhancement, 1.0 means maximum enhancement. Ignored if face enhancement is disabled.",
        "type": "number"
      },
      "face_enhancement_creativity": {
        "maximum": 1,
        "default": 0,
        "minimum": 0,
        "description": "Creativity level for face enhancement. 0.0 means no creativity, 1.0 means maximum creativity. Ignored if face enhancement is disabled.",
        "type": "number"
      },
      "crop_to_fill": {
        "default": false,
        "type": "boolean"
      },
      "sharpen": {
        "description": "Sharpening level (0.0-1.0). Default varies by model.",
        "anyOf": [
          {
            "minimum": 0,
            "maximum": 1,
            "type": "number"
          },
          {
            "type": "null"
          }
        ]
      }
    },
    "type": "object",
    "required": [
      "image_url"
    ]
  },
  "openai/gpt-image-2.6/flare/text-to-image": {"description":"GPT Image 2.6 generation inputs.","required":["prompt"],"properties":{"image_size":{"anyOf":[{"properties":{"width":{"description":"The width of the generated image.","exclusiveMinimum":0,"maximum":14142,"type":"integer","default":512},"height":{"description":"The height of the generated image.","exclusiveMinimum":0,"maximum":14142,"type":"integer","default":512}},"type":"object"},{"type":"string","enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9","auto"]}],"description":"The size of the generated image. Supports preset names, explicit {width, height}, or 'auto' to let the model pick the best size. Concrete sizes must have both dimensions as multiples of 16, max edge 3840px, aspect ratio <= 3:1, total pixels between 655,360 and 8,294,400.","default":"landscape_4_3"},"svg_model":{"enum":["gpt-6-astra","gpt-5.5","gpt-5.4","gpt-5.6-terra","gpt-6-luna","gpt-6-sol"],"description":"SVG only: the model that converts the generated reference image into vector paths. Larger models produce more accurate shapes.","type":"string","default":"gpt-6-astra"},"num_images":{"minimum":1,"maximum":10,"description":"Number of images to generate. Must be 1 for SVG output. For GIF output, all frames of all outputs share the request's pixel budget.","type":"integer","default":1},"frame_count":{"minimum":2,"description":"GIF only: number of frames. image_size applies to each frame; reduce size or count if the request exceeds the pixel budget.","maximum":16,"type":"integer","default":9},"prompt":{"minLength":1,"description":"The prompt for image generation","type":"string","maxLength":32000},"background":{"enum":["auto","transparent","opaque"],"description":"Background for the generated image","type":"string","default":"auto"},"reasoning_effort":{"enum":["low","medium","high"],"description":"How much the model plans before rendering, independently of quality (OpenAI `complexity`). Higher levels can help with dense text and complex layouts but add latency.","type":"string","default":"high"},"quality":{"enum":["auto","low","medium","high","xhigh","max"],"description":"Rendering quality for the generated image. For SVG output it controls the reference image used to create the vector.","type":"string","default":"high"},"sync_mode":{"description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history.","type":"boolean","default":false},"frame_duration_ms":{"minimum":20,"description":"GIF only: milliseconds per frame, rounded to 10 ms.","maximum":2000,"type":"integer","default":200},"output_format":{"enum":["jpeg","png","webp","gif","svg"],"description":"Output format for the images. 'gif' returns an animation and 'svg' a vector image.","type":"string","default":"png"},"enable_safety_checker":{"description":"Authorized callers may set false to request relaxed screening.","type":"boolean","default":true},"output_compression":{"anyOf":[{"maximum":100,"type":"integer","minimum":0},{"type":"null"}],"description":"Compression level from 0 to 100. Only supported when output_format is 'jpeg' or 'webp'."}},"type":"object"},
  "openai/gpt-image-2.6/flare/edit": {"description":"GPT Image 2.6 edit inputs with model-specific quality and compression.","required":["prompt","image_urls"],"properties":{"num_images":{"minimum":1,"maximum":10,"description":"Number of images to generate. Must be 1 for SVG output. For GIF output, all frames of all outputs share the request's pixel budget.","type":"integer","default":1},"frame_count":{"minimum":2,"description":"GIF only: number of frames. image_size applies to each frame; reduce size or count if the request exceeds the pixel budget.","maximum":16,"type":"integer","default":9},"prompt":{"minLength":1,"description":"The prompt for image generation","type":"string","maxLength":32000},"reasoning_effort":{"enum":["low","medium","high"],"description":"How much the model plans before rendering, independently of quality (OpenAI `complexity`). Higher levels can help with dense text and complex layouts but add latency.","type":"string","default":"high"},"sync_mode":{"description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history.","type":"boolean","default":false},"image_urls":{"description":"The URLs of the images to use as a reference for the generation. A maximum of 16 images are allowed.","items":{"type":"string"},"type":"array","maxItems":16},"enable_safety_checker":{"description":"Authorized callers may set false to request relaxed screening.","type":"boolean","default":true},"markup_image_url":{"anyOf":[{"type":"string"},{"type":"null"}],"description":"Transparent PNG containing only annotations (circles, arrows, notes) that guide the edit of the first image. Must match the first image's dimensions. Cannot be combined with mask_url. Reference images are sent unmodified when set."},"output_format":{"enum":["jpeg","png","webp","gif"],"description":"Output format for the images. 'gif' returns an animation.","type":"string","default":"png"},"output_compression":{"anyOf":[{"maximum":100,"type":"integer","minimum":0},{"type":"null"}],"description":"Compression level from 0 to 100. Only supported when output_format is 'jpeg' or 'webp'."},"background":{"enum":["auto","transparent","opaque"],"description":"Background for the generated image","type":"string","default":"auto"},"quality":{"enum":["auto","low","medium","high","xhigh","max"],"description":"Rendering quality for the generated image. For SVG output it controls the reference image used to create the vector.","type":"string","default":"high"},"image_size":{"anyOf":[{"properties":{"width":{"description":"The width of the generated image.","exclusiveMinimum":0,"maximum":14142,"type":"integer","default":512},"height":{"description":"The height of the generated image.","exclusiveMinimum":0,"maximum":14142,"type":"integer","default":512}},"type":"object"},{"type":"string","enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9","auto"]}],"description":"The size of the generated image. Use 'auto' to infer from input images.","default":"auto"},"frame_duration_ms":{"minimum":20,"description":"GIF only: milliseconds per frame, rounded to 10 ms.","maximum":2000,"type":"integer","default":200},"mask_url":{"anyOf":[{"type":"string"},{"type":"null"}],"description":"Mask image URL. White marks regions to edit and black marks regions to keep."}},"type":"object"},
  "openai/gpt-image-2.6/sunburst/text-to-image": {"type":"object","description":"GPT Image 2.6 generation inputs.","required":["prompt"],"properties":{"frame_duration_ms":{"default":200,"type":"integer","description":"GIF only: milliseconds per frame, rounded to 10 ms.","maximum":2000,"minimum":20},"prompt":{"type":"string","maxLength":32000,"minLength":1,"description":"The prompt for image generation"},"output_compression":{"description":"Compression level from 0 to 100. Only supported when output_format is 'jpeg' or 'webp'.","anyOf":[{"type":"integer","maximum":100,"minimum":0},{"type":"null"}]},"output_format":{"default":"png","type":"string","enum":["jpeg","png","webp","gif","svg"],"description":"Output format for the images. 'gif' returns an animation and 'svg' a vector image."},"svg_model":{"default":"gpt-6-astra","type":"string","enum":["gpt-6-astra","gpt-5.5","gpt-5.4","gpt-5.6-terra","gpt-6-luna","gpt-6-sol"],"description":"SVG only: the model that converts the generated reference image into vector paths. Larger models produce more accurate shapes."},"image_size":{"default":"landscape_4_3","description":"The size of the generated image. Supports preset names, explicit {width, height}, or 'auto' to let the model pick the best size. Concrete sizes must have both dimensions as multiples of 16, max edge 3840px, aspect ratio <= 3:1, total pixels between 655,360 and 8,294,400.","anyOf":[{"type":"object","properties":{"width":{"default":512,"type":"integer","description":"The width of the generated image.","maximum":14142,"exclusiveMinimum":0},"height":{"default":512,"type":"integer","description":"The height of the generated image.","maximum":14142,"exclusiveMinimum":0}}},{"type":"string","enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9","auto"]}]},"enable_safety_checker":{"default":true,"type":"boolean","description":"Authorized callers may set false to request relaxed screening."},"background":{"default":"auto","type":"string","enum":["auto","transparent","opaque"],"description":"Background for the generated image"},"num_images":{"default":1,"type":"integer","description":"Number of images to generate. Must be 1 for SVG output. For GIF output, all frames of all outputs share the request's pixel budget.","maximum":10,"minimum":1},"quality":{"default":"high","type":"string","enum":["auto","low","medium","high","xhigh","max"],"description":"Rendering quality for the generated image. For SVG output it controls the reference image used to create the vector."},"sync_mode":{"default":false,"type":"boolean","description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history."},"frame_count":{"default":9,"type":"integer","description":"GIF only: number of frames. image_size applies to each frame; reduce size or count if the request exceeds the pixel budget.","maximum":16,"minimum":2},"reasoning_effort":{"default":"high","type":"string","enum":["low","medium","high"],"description":"How much the model plans before rendering, independently of quality (OpenAI `complexity`). Higher levels can help with dense text and complex layouts but add latency."}}},
  "openai/gpt-image-2.6/sunburst/edit": {"type":"object","description":"GPT Image 2.6 edit inputs with model-specific quality and compression.","required":["prompt","image_urls"],"properties":{"frame_duration_ms":{"default":200,"type":"integer","description":"GIF only: milliseconds per frame, rounded to 10 ms.","maximum":2000,"minimum":20},"output_compression":{"description":"Compression level from 0 to 100. Only supported when output_format is 'jpeg' or 'webp'.","anyOf":[{"type":"integer","maximum":100,"minimum":0},{"type":"null"}]},"enable_safety_checker":{"default":true,"type":"boolean","description":"Authorized callers may set false to request relaxed screening."},"background":{"default":"auto","type":"string","enum":["auto","transparent","opaque"],"description":"Background for the generated image"},"num_images":{"default":1,"type":"integer","description":"Number of images to generate. Must be 1 for SVG output. For GIF output, all frames of all outputs share the request's pixel budget.","maximum":10,"minimum":1},"sync_mode":{"default":false,"type":"boolean","description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history."},"frame_count":{"default":9,"type":"integer","description":"GIF only: number of frames. image_size applies to each frame; reduce size or count if the request exceeds the pixel budget.","maximum":16,"minimum":2},"image_urls":{"items":{"type":"string"},"type":"array","description":"The URLs of the images to use as a reference for the generation. A maximum of 16 images are allowed.","maxItems":16},"prompt":{"type":"string","maxLength":32000,"minLength":1,"description":"The prompt for image generation"},"markup_image_url":{"description":"Transparent PNG containing only annotations (circles, arrows, notes) that guide the edit of the first image. Must match the first image's dimensions. Cannot be combined with mask_url. Reference images are sent unmodified when set.","anyOf":[{"type":"string"},{"type":"null"}]},"output_format":{"default":"png","type":"string","enum":["jpeg","png","webp","gif"],"description":"Output format for the images. 'gif' returns an animation."},"image_size":{"default":"auto","description":"The size of the generated image. Use 'auto' to infer from input images.","anyOf":[{"type":"object","properties":{"width":{"default":512,"type":"integer","description":"The width of the generated image.","maximum":14142,"exclusiveMinimum":0},"height":{"default":512,"type":"integer","description":"The height of the generated image.","maximum":14142,"exclusiveMinimum":0}}},{"type":"string","enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9","auto"]}]},"mask_url":{"description":"Mask image URL. White marks regions to edit and black marks regions to keep.","anyOf":[{"type":"string"},{"type":"null"}]},"quality":{"default":"high","type":"string","enum":["auto","low","medium","high","xhigh","max"],"description":"Rendering quality for the generated image. For SVG output it controls the reference image used to create the vector."},"reasoning_effort":{"default":"high","type":"string","enum":["low","medium","high"],"description":"How much the model plans before rendering, independently of quality (OpenAI `complexity`). Higher levels can help with dense text and complex layouts but add latency."}}},
  "bytedance/seedream/v5.5/text-to-image": {"type":"object","required":["prompt"],"properties":{"output_format":{"default":"png","description":"The file format of the generated image.","enum":["jpeg","png"],"type":"string"},"num_images":{"type":"integer","maximum":6,"default":1,"description":"Number of separate model generations to run with the prompt.","minimum":1},"background":{"default":"auto","description":"`auto` lets the model choose from the prompt and output format. `transparent` returns an RGBA image and requires `output_format=png`.","enum":["auto","opaque","transparent"],"type":"string"},"image_size":{"default":"auto_2K","description":"The size of the generated image. Total pixels must be between 921600 and 4624220, with aspect ratio between 1/16 and 16.","anyOf":[{"type":"object","properties":{"height":{"maximum":14142,"default":512,"description":"The height of the generated image.","exclusiveMinimum":0,"type":"integer"},"width":{"maximum":14142,"default":512,"description":"The width of the generated image.","exclusiveMinimum":0,"type":"integer"}}},{"enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9","auto_1K","auto_1.5K","auto_2K"],"type":"string"}]},"watermark":{"default":false,"description":"Whether to add the provider's visible watermark.","type":"boolean"},"prompt":{"description":"The text prompt used to generate the image.","type":"string"},"enable_safety_checker":{"default":true,"description":"If set to true, the safety checker will be enabled. Disabling it requires account authorization; unauthorized requests are always checked.","type":"boolean"},"sync_mode":{"default":false,"description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history.","type":"boolean"}}},
  "bytedance/seedream/v5.5/edit": {"type":"object","required":["prompt","image_urls"],"properties":{"output_format":{"default":"png","description":"The file format of the generated image.","enum":["jpeg","png"],"type":"string"},"num_images":{"type":"integer","maximum":6,"default":1,"description":"Number of separate model generations to run with the prompt.","minimum":1},"background":{"default":"auto","description":"`auto` lets the model choose from the prompt and output format. `transparent` returns an RGBA image and requires `output_format=png`.","enum":["auto","opaque","transparent"],"type":"string"},"image_size":{"default":"auto_2K","description":"The size of the generated image. Total pixels must be between 921600 and 4624220, with aspect ratio between 1/16 and 16.","anyOf":[{"type":"object","properties":{"height":{"maximum":14142,"default":512,"description":"The height of the generated image.","exclusiveMinimum":0,"type":"integer"},"width":{"maximum":14142,"default":512,"description":"The width of the generated image.","exclusiveMinimum":0,"type":"integer"}}},{"enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9","auto_1K","auto_1.5K","auto_2K"],"type":"string"}]},"prompt":{"description":"The text prompt used to edit the image.","type":"string"},"watermark":{"default":false,"description":"Whether to add the provider's visible watermark.","type":"boolean"},"image_urls":{"description":"List of URLs of input reference images. Up to 10 images are supported; if more are sent, only the last 10 are used.","items":{"type":"string"},"type":"array"},"enable_safety_checker":{"default":true,"description":"If set to true, the safety checker will be enabled. Disabling it requires account authorization; unauthorized requests are always checked.","type":"boolean"},"sync_mode":{"default":false,"description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history.","type":"boolean"}}},
  "minimax/h3-image/text-to-image": {"type":"object","properties":{"enable_prompt_expansion":{"type":"boolean","description":"Rewrite the prompt with a language model into a detailed image description before generation. If expansion fails, the request fails instead of generating from the unexpanded prompt.","default":true},"sync_mode":{"type":"boolean","description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history.","default":false},"image_size":{"anyOf":[{"type":"object","properties":{"height":{"type":"integer","exclusiveMinimum":0,"description":"The height of the generated image.","default":512,"maximum":14142},"width":{"type":"integer","exclusiveMinimum":0,"description":"The width of the generated image.","default":512,"maximum":14142}}},{"type":"string","enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9"]}],"description":"The exact output size. Output area must be 655360 to 20000000 pixels, inclusive, with aspect ratio between 1:3 and 3:1, inclusive.","default":{"height":2048,"width":2048}},"prompt":{"type":"string","maxLength":32000,"description":"The prompt to generate an image from. With prompt expansion on, it is rewritten into the long, complete description the model works best with; with it off, it is used verbatim.","minLength":1},"num_images":{"type":"integer","minimum":1,"description":"The number of images to generate, all from one expanded prompt.","default":1,"maximum":10},"output_format":{"type":"string","enum":["jpeg","png","webp","jpg"],"default":"png","description":"The format of the generated image."}},"required":["prompt"]},
  "minimax/h3-image/edit": {"type":"object","properties":{"image_urls":{"items":{"type":"string"},"type":"array","maxItems":16,"description":"The images to edit or compose, at most 16, in the order the prompt cites them. Each side must be 128 to 8192 pixels.","minItems":1},"prompt":{"type":"string","maxLength":32000,"description":"The edit to make. Refer to the input images as Image 1, Image 2, ... in `image_urls` order.","minLength":1},"sync_mode":{"type":"boolean","description":"If `True`, the media will be returned as a data URI and the output data won't be available in the request history.","default":false},"image_size":{"anyOf":[{"type":"object","properties":{"height":{"type":"integer","exclusiveMinimum":0,"description":"The height of the generated image.","default":512,"maximum":14142},"width":{"type":"integer","exclusiveMinimum":0,"description":"The width of the generated image.","default":512,"maximum":14142}}},{"type":"string","enum":["square_hd","square","portrait_4_3","portrait_16_9","landscape_4_3","landscape_16_9","auto"]}],"description":"The size of the generated image. Output area must be 655360 to 20000000 pixels, inclusive, with aspect ratio between 1:3 and 3:1, inclusive. `auto` keeps the first image's aspect ratio, limited to 1:3..3:1, within a 2048x2048 area.","default":"auto"},"num_images":{"type":"integer","minimum":1,"description":"The number of images to generate, all from one expanded prompt.","default":1,"maximum":10},"output_format":{"type":"string","enum":["jpeg","png","webp","jpg"],"default":"png","description":"The format of the generated image."}},"required":["prompt","image_urls"]},
  "meta/muse-image/text-to-image": {"properties":{"prompt":{"description":"The text prompt used to generate or edit the image.","minLength":1,"type":"string"},"num_images":{"default":1,"description":"The number of images to generate.","maximum":10,"minimum":1,"type":"integer"},"output_format":{"default":"webp","description":"The format of the generated image.","enum":["jpeg","png","webp"],"type":"string"},"aspect_ratio":{"description":"Any custom output aspect ratio as \"width:height\", for example \"16:9\", \"5:4\", or \"1920:1200\". Common presets are \"21:9\", \"16:9\", \"4:3\", \"3:2\", \"1:1\", \"2:3\", \"3:4\", \"9:16\", \"9:21\". The ratio must be between 1:16 and 16:1, the range Muse supports. Only the ratio is used: Muse renders it at its own fixed resolution of roughly 2.5 megapixels, so \"1920:1200\" and \"960:600\" both return the same 1920x1200 image. If omitted, Muse chooses the output dimensions automatically.","anyOf":[{"type":"string","pattern":"^[1-9][0-9]{0,4}:[1-9][0-9]{0,4}$"},{"type":"null"}]},"sync_mode":{"default":false,"description":"If `True`, the image is returned as a data URI and is not persisted in the request history.","type":"boolean"}},"required":["prompt"],"type":"object"},
  "meta/muse-image/edit": {"properties":{"prompt":{"description":"The text prompt used to generate or edit the image.","minLength":1,"type":"string"},"num_images":{"default":1,"description":"The number of edited images to generate.","maximum":10,"minimum":1,"type":"integer"},"output_format":{"default":"webp","description":"The format of the generated image.","enum":["jpeg","png","webp"],"type":"string"},"aspect_ratio":{"description":"Any custom output aspect ratio as \"width:height\", for example \"16:9\", \"5:4\", or \"1920:1200\". Common presets are \"21:9\", \"16:9\", \"4:3\", \"3:2\", \"1:1\", \"2:3\", \"3:4\", \"9:16\", \"9:21\". The ratio must be between 1:16 and 16:1, the range Muse supports. Only the ratio is used: Muse renders it at its own fixed resolution of roughly 2.5 megapixels, so \"1920:1200\" and \"960:600\" both return the same 1920x1200 image. If omitted, Muse chooses the output dimensions automatically.","anyOf":[{"type":"string","pattern":"^[1-9][0-9]{0,4}:[1-9][0-9]{0,4}$"},{"type":"null"}]},"sync_mode":{"default":false,"description":"If `True`, the image is returned as a data URI and is not persisted in the request history.","type":"boolean"},"image_urls":{"description":"Reference images used for the edit. Provide between 1 and 10 HTTP(S) or data URLs.","items":{"type":"string"},"maxItems":10,"minItems":1,"type":"array"}},"required":["prompt","image_urls"],"type":"object"},
  // Verified 2026-11-26: https://fal.ai/models/kling/v4/text-to-image/api (series_amount and elements omitted: never sent).
  "kling/v4/text-to-image": {"type":"object","required":["prompt"],"properties":{"prompt":{"type":"string","minLength":1,"maxLength":50000},"num_images":{"type":"integer","minimum":1,"maximum":9,"default":1},"resolution":{"type":"string","enum":["2K","4K","8K"],"default":"2K"},"aspect_ratio":{"type":"string","enum":["auto","16:9","9:16","1:1","4:3","3:4","3:2","2:3","21:9"],"default":"auto"},"result_type":{"type":"string","enum":["single","series"],"default":"single"},"sync_mode":{"type":"boolean","default":false}}},
  "kling/v4/image-to-image": {"type":"object","required":["prompt","image_urls"],"properties":{"prompt":{"type":"string","minLength":1,"maxLength":50000},"num_images":{"type":"integer","minimum":1,"maximum":9,"default":1},"resolution":{"type":"string","enum":["2K","4K","8K"],"default":"2K"},"aspect_ratio":{"type":"string","enum":["auto","16:9","9:16","1:1","4:3","3:4","3:2","2:3","21:9"],"default":"auto"},"result_type":{"type":"string","enum":["single","series"],"default":"single"},"sync_mode":{"type":"boolean","default":false},"image_urls":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"string"}}}},
};
