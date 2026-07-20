import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'accent' | 'destructive' | 'neutral';
  fullWidth?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'neutral',
  fullWidth = false,
  className = '',
  style,
  ...props
}) => {
  let variantClass = '';
  if (variant === 'primary') variantClass = 'neo-btn-primary';
  else if (variant === 'accent') variantClass = 'neo-btn-accent';
  else if (variant === 'destructive') variantClass = 'neo-btn-destructive';
  else if (variant === 'secondary') variantClass = 'neo-btn-secondary';

  const widthStyle = fullWidth ? { width: '100%' } : {};

  return (
    <button
      className={`neo-btn ${variantClass} ${className}`}
      style={{ ...widthStyle, ...style }}
      {...props}
    >
      {children}
    </button>
  );
};
