import React from 'react';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  type?: 'error' | 'warning' | 'success' | 'info';
  label: string;
}

export const Badge: React.FC<BadgeProps> = ({
  type = 'info',
  label,
  className = '',
  style,
  ...props
}) => {
  let badgeClass = 'flat-badge-info';
  if (type === 'error') badgeClass = 'flat-badge-error';
  else if (type === 'warning') badgeClass = 'flat-badge-warning';
  else if (type === 'success') badgeClass = 'flat-badge-success';

  return (
    <span
      className={`flat-badge ${badgeClass} ${className}`}
      style={style}
      {...props}
    >
      {label}
    </span>
  );
};
