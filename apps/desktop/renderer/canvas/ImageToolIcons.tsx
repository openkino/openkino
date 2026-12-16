import { createElement } from 'react';
import { imageToolIcons } from '../../../../packages/shared/media/image-tool-icons';

function toolIcon(name: keyof typeof imageToolIcons) {
  return function ImageToolIcon({ size = 16 }: { size?: number }) {
    return (
      <svg
        width={size}
        height={size}
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth={1.7}
        strokeLinecap='round'
        strokeLinejoin='round'
        aria-hidden='true'
        data-image-tool-icon={name}
      >
        {imageToolIcons[name].map(([tag, props], index) => createElement(tag, { ...props, key: index }))}
      </svg>
    );
  };
}

export const ColoredPencilIcon = toolIcon('coloredPencil');
export const MinimalSketchIcon = toolIcon('minimalSketch');
export const DoodleIcon = toolIcon('doodle');
export const RelightIcon = toolIcon('relight');
export const ViewAngleIcon = toolIcon('angle');
export const EditImageIcon = toolIcon('edit');
