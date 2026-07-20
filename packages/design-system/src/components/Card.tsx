import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  selected?: boolean;
  elevation?: 'sm' | 'md' | 'lg';
  interactive?: boolean;
}

export const Card: React.FC<CardProps> = ({
  children,
  selected = false,
  elevation = 'sm',
  interactive = false,
  className = '',
  style,
  ...props
}) => {
  const elevClass = elevation === 'lg' ? 'raised-lg' : elevation === 'md' ? 'raised-md' : 'raised-sm';
  const interactiveStyle = interactive ? { cursor: 'pointer' } : {};

  return (
    <div
      className={`neo-card ${elevClass} ${selected ? 'selected' : ''} ${className}`}
      style={{ ...interactiveStyle, ...style }}
      {...props}
    >
      {children}
    </div>
  );
};
