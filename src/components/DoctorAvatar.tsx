import React from 'react';
import { User } from 'lucide-react';

interface DoctorAvatarProps {
  src?: string;
  name: string;
  sizeClass?: string;
}

export function DoctorAvatar({ src, name, sizeClass = 'w-12 h-12' }: DoctorAvatarProps) {
  const [failed, setFailed] = React.useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${sizeClass} rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 shrink-0`}
        aria-label={name}
      >
        <User className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100`}
    />
  );
}
