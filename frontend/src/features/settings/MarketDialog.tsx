import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog, IconButton, Stack, Typography } from '@mui/material'
import { ArrowLeft, X } from '@phosphor-icons/react'
import { useReducedMotion } from 'framer-motion'

type Props = {
  open?: boolean
  title: string
  id: string
  maxWidth?: number
  onClose: () => void
  onBack?: () => void
  backLabel?: string
  closeLabel?: string
  busy?: boolean
  actions?: ReactNode
  children: ReactNode
}

export function MarketDialog({open,title,id,maxWidth,onClose,onBack,backLabel,closeLabel,busy,actions,children}:Props){
  const reduced = useReducedMotion()
  const [shown,setShown] = useState(true)
  const backButton = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const detail = Boolean(onBack)
  const wasDetail = useRef(detail)
  useLayoutEffect(() => {
    if (detail) backButton.current?.focus({preventScroll:true})
    else if (wasDetail.current) closeButton.current?.focus({preventScroll:true})
    wasDetail.current = detail
  }, [detail])
  const close = () => open === undefined ? setShown(false) : onClose()
  return <Dialog open={open ?? shown} TransitionProps={{onExited:open===undefined?onClose:undefined}} fullWidth maxWidth={false} aria-labelledby={id}
    transitionDuration={reduced ? 0 : 180}
    onClose={(_,reason)=>{if(!busy)(reason==='escapeKeyDown' && onBack ? onBack : close)()}}
    sx={{'& .MuiDialog-paper':{m:{xs:1,sm:3},maxWidth:maxWidth??(id==='files-title'?1200:1100),width:{xs:'calc(100% - 16px)',sm:'calc(100% - 48px)'},height:'min(760px,94dvh)',maxHeight:'96dvh',borderRadius:'20px',overflow:'hidden',overscrollBehavior:'contain',
      '@media (prefers-reduced-motion:no-preference)':{
        animation:'marketPaperIn 190ms cubic-bezier(0.22, 1, 0.36, 1)',
        '@keyframes marketPaperIn':{from:{opacity:0,transform:'scale(0.975) translateY(6px)'},to:{opacity:1,transform:'scale(1) translateY(0)'}},
        '& button:not(:disabled)':{transition:'background-color 160ms ease, color 160ms ease, transform 140ms ease'},
        '& button:not(:disabled):active':{transform:'scale(.98)'},
        '& .MuiDialogContent-root':{animation:'marketReveal 180ms cubic-bezier(0.22, 1, 0.36, 1)'},
        '@keyframes marketReveal':{from:{opacity:0,transform:'translateY(4px)'},to:{opacity:1,transform:'none'}}
      }}}}>
    <Stack direction="row" alignItems="center" gap={1} sx={{px:{xs:1.5,sm:3},pt:2,pb:1}}>
      {onBack&&<IconButton ref={backButton} aria-label={backLabel} disabled={busy} onClick={onBack}><ArrowLeft/></IconButton>}
      <Typography id={id} component="h2" sx={{fontSize:22,fontWeight:650,flex:1,minWidth:0,overflowWrap:'anywhere',display:'-webkit-box',WebkitLineClamp:2,WebkitBoxOrient:'vertical',overflow:'hidden'}}>{title}</Typography>
      {actions}
      <IconButton ref={closeButton} aria-label={closeLabel||'Закрыть'} disabled={busy} onClick={close}><X size={20}/></IconButton>
    </Stack>
    {children}
  </Dialog>
}
