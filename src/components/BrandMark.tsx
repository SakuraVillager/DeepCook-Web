// All variants use the paths from Android res/drawable/ic_launcher.xml.
const hat = 'M33,60C17,57 22,35 37,36C39,18 66,18 70,36C86,34 91,57 75,60L73,80L35,80Z'
const bands = 'M39,64h30v5h-30zM40,74h28v3h-28z'
const brown = '#805600'

export function BrandMark({ variant = 'original' }: { variant?: 'original' | 'monochrome' | 'outline' } = {}) {
  return (
    <svg
      className="brand-mark"
      viewBox="0 0 108 108"
      aria-hidden="true"
      focusable="false"
    >
      {variant === 'original' && <>
        <path fill="#FFE0A3" d="M0,0h108v108h-108z" />
        <path fill={brown} d={hat} />
        <path fill="#FFFBF4" d={bands} />
      </>}
      {variant === 'monochrome' && <path fill="#fff" fillRule="evenodd" d={`${hat} ${bands}`} />}
      {variant === 'outline' && <>
        <path fill="none" stroke={brown} strokeWidth="5" strokeLinejoin="round" d={hat} />
        <path fill={brown} d={bands} />
      </>}
    </svg>
  )
}
