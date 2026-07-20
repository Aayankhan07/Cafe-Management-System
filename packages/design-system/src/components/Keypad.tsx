import React from 'react';
import { Button } from './Button';

export interface KeypadProps {
  onKeyPress: (num: string) => void;
  onClear: () => void;
  onBackspace: () => void;
  onSubmit?: () => void;
}

export const Keypad: React.FC<KeypadProps> = ({
  onKeyPress,
  onClear,
  onBackspace,
  onSubmit,
}) => {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3, 72px)',
        gap: '16px',
        justifyContent: 'center',
        padding: '16px',
        backgroundColor: 'var(--surface-raised)',
        borderRadius: '24px',
        boxShadow: 'var(--elevation-pressed)',
        width: 'max-content',
        margin: '0 auto',
      }}
    >
      {keys.map((key) => (
        <Button
          key={key}
          onClick={() => onKeyPress(key)}
          style={{
            width: '72px',
            height: '72px',
            borderRadius: '50%',
            fontSize: '22px',
            fontWeight: 700,
          }}
        >
          {key}
        </Button>
      ))}
      <Button
        onClick={onClear}
        variant="destructive"
        style={{
          width: '72px',
          height: '72px',
          borderRadius: '50%',
          fontSize: '16px',
          fontWeight: 700,
        }}
      >
        C
      </Button>
      <Button
        onClick={() => onKeyPress('0')}
        style={{
          width: '72px',
          height: '72px',
          borderRadius: '50%',
          fontSize: '22px',
          fontWeight: 700,
        }}
      >
        0
      </Button>
      <Button
        onClick={onBackspace}
        style={{
          width: '72px',
          height: '72px',
          borderRadius: '50%',
          fontSize: '20px',
          fontWeight: 700,
        }}
      >
        ⌫
      </Button>
      {onSubmit && (
        <Button
          onClick={onSubmit}
          variant="accent"
          style={{
            gridColumn: 'span 3',
            height: '56px',
            borderRadius: '16px',
            fontSize: '18px',
            fontWeight: 700,
            marginTop: '8px',
          }}
        >
          OK / Submit
        </Button>
      )}
    </div>
  );
};
