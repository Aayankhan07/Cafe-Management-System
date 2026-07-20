import React from 'react';
import { Card } from './Card';
import { Button } from './Button';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
}) => {
  if (!isOpen) return null;

  return (
    <div className="scrim" onClick={onClose}>
      <Card
        elevation="lg"
        className="neo-modal"
        onClick={(e) => e.stopPropagation()} // Prevent closing when clicking card body
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '16px',
            borderBottom: '1px solid var(--shadow-dark)',
            paddingBottom: '12px',
          }}
        >
          <h2 style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-primary)' }}>
            {title}
          </h2>
          <Button
            onClick={onClose}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '14px',
              minWidth: 'auto',
            }}
          >
            ✕
          </Button>
        </div>
        <div style={{ maxHeight: '70vh', overflowY: 'auto', paddingRight: '4px' }}>
          {children}
        </div>
      </Card>
    </div>
  );
};
