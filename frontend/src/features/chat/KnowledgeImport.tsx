import { useEffect, useRef, useState } from 'react'
import './KnowledgeImport.css'

type Handle = { name:string; kind:string; getFile():Promise<File>; values():AsyncIterable<Handle> }
type Item = { name:string; read?:()=>Promise<File>; connector?:number; file_id?:string; stamp?:string; revision?:number; version?:string }
type Props = { pid:string; request:(route:string,method?:string,body?:unknown)=>Promise<any>; refresh:()=>void }
const eligible = (name:string) => name.length<=255 && !name.split('/').some(p=>/^([.~]|node_modules$|vendor$|dist$|build$|credentials[.]|secrets?[.])/i.test(p))
  && /\.(txt|md|rst|csv|tsv|py|js|ts|tsx|jsx|java|cpp|c|h|hpp|cs|rs|go|sql|html|css|xml|kt|swift|php|rb|vue|pdf|docx|xlsx|jpg|jpeg|png|bmp|tiff?|webp)$/i.test(name)
const encode = (file:File) => new Promise<string>((resolve,reject)=>{
  const reader = new FileReader()
  reader.onload = ()=>resolve(String(reader.result).split(',')[1])
  reader.onerror = ()=>reject(new Error('Ошибка чтения'))
  reader.readAsDataURL(file)
})

export default function KnowledgeImport({pid,request,refresh}:Props){
  const [accounts,setAccounts]=useState<{id:number;name:string}[]>([])
  const [account,setAccount]=useState(''), [link,setLink]=useState('')
  const [pending,setPending]=useState<Item[]>([]), [status,setStatus]=useState('')
  const [errors,setErrors]=useState<string[]>([]), [watch,setWatch]=useState(false)
  const [busy,setBusy]=useState(false)
  const running=useRef(false), epoch=useRef(0), current=useRef<Item[]>([])
  const latest=useRef(refresh)
  latest.current=refresh
  const picker=useRef<HTMLInputElement|null>(null)
  useEffect(()=>{
    const token=++epoch.current
    request('/connectors').then(rows=>{
      if(token===epoch.current)setAccounts(rows.filter((r:{type:string})=>r.type==='google'))
    }).catch(()=>{if(token===epoch.current)setErrors(['Не удалось загрузить подключения Google'])})
    return ()=>{epoch.current++}
  },[pid])
  async function sync(){
    if(running.current || !current.current.length)return
    running.current=true
    const token=epoch.current
    const batch=current.current
    const failures:string[]=[]
    let updated=0
    setBusy(true)
    try{
      for(const [i,item] of batch.entries()){
        if(token!==epoch.current)return
        try{
          let body:Record<string,unknown>={connector:item.connector,file_id:item.file_id,version:item.version,revision:item.revision}
          let stamp=''
          if(item.read){
            const file=await item.read()
            stamp=file.lastModified+'-'+file.size
            if(item.stamp===stamp)continue
            if(file.size>12582912)throw new Error('Больше 12 МБ')
            body={name:item.name,folder:'selected',content:await encode(file),revision:item.revision}
          }
          if(token!==epoch.current)return
          setStatus('Проверяю '+(i+1)+' из '+batch.length+' · '+item.name)
          const res=await request('/projects/'+pid+'/knowledge','POST',body)
          if(!res.unchanged){
            item.revision=res.revision
            item.version=res.version
            item.stamp=stamp
            updated++
          }
        }catch(e){failures.push(item.name+' — '+(e instanceof Error?e.message:'Ошибка чтения'))}
      }
      if(token!==epoch.current)return
      setStatus('В индексе '+(batch.length-failures.length)+' из '+batch.length+' · обновлено '+updated)
      setErrors(failures)
      if(updated)latest.current()
    }finally{
      running.current=false
      setBusy(false)
    }
  }
  useEffect(()=>{
    if(!watch)return
    const id=setInterval(()=>void sync(),60000)
    return ()=>clearInterval(id)
  },[watch])
  async function preview(rows:Item[]){
    const token=epoch.current
    if(rows.length){
      setBusy(true)
      try{
        const revisions:number[]=await request('/projects/'+pid+'/knowledge/preview','POST',
          rows.map(({name,file_id,connector})=>({name,folder:'selected',file_id,connector})))
        if(token!==epoch.current)return
        rows.forEach((row,i)=>{row.revision=revisions[i]})
      }catch{
        setErrors(['Не удалось проверить версии в проекте. Попробуйте ещё раз.'])
        return
      }finally{setBusy(false)}
    }
    setErrors([])
    setStatus(rows.length?'':'Подходящих файлов нет')
    setPending(rows)
  }
  async function choose(){
    const pick=(window as Window & {showDirectoryPicker?:()=>Promise<Handle>}).showDirectoryPicker
    if(!pick){picker.current?.click();return}
    const rows:Item[]=[]
    async function walk(dir:Handle,base:string){
      for await(const h of dir.values()){
        const name=base+'/'+h.name
        if(h.kind==='directory' && eligible(name+'/a.txt'))await walk(h,name)
        if(h.kind==='file' && eligible(name))rows.push({name,read:()=>h.getFile()})
        if(rows.length>200)throw new Error('Более 200 файлов. Выберите подпапку.')
      }
    }
    try{
      const dir=await pick.call(window)
      await walk(dir,dir.name)
      preview(rows)
    }catch(e){
      if(e instanceof Error && e.name!=='AbortError')setErrors([e.message])
    }
  }
  function stop(){
    epoch.current++
    setWatch(false)
    setBusy(running.current)
    current.current=[]
    setStatus('Обновление остановлено. Сохранённые материалы остаются в проекте.')
  }
  return <details className="kb-import">
    <summary>Добавить файлы в базу знаний</summary>
    <p>PDF, Word, Excel, изображения и код. До 12 МБ на файл. Для поиска сохраняется текст. После выбора сверим имена с проектом. Содержимое отправится после подтверждения. Оригиналы останутся у вас.</p>
    {!watch&&!busy&&!pending.length&&<>
      <button type="button" onClick={()=>void choose()}>Выбрать папку</button>
      <input hidden type="file" multiple ref={el=>{picker.current=el;el?.setAttribute('webkitdirectory','')}} onChange={e=>{
        const rows=Array.from(e.target.files||[]).filter(f=>eligible(f.webkitRelativePath)).map(f=>({name:f.webkitRelativePath,read:async()=>f}))
        e.target.value=''
        if(rows.length>200)setErrors(['Более 200 файлов. Выберите подпапку.'])
        else preview(rows)
      }}/>
      {accounts.length>0?<form onSubmit={e=>{
        e.preventDefault()
        const id=link.trim().match(/(?:\/d\/|[?&]id=|^)([\w-]{8,})(?:[/?&#]|$)/)?.[1]
        if(!id){setErrors(['Вставьте ссылку на файл Google Диска']);return}
        preview([{name:'Google Диск · '+id,file_id:id,connector:Number(account||accounts[0].id)}])
      }}>
        <select aria-label="Аккаунт Google" value={account||accounts[0].id} onChange={e=>setAccount(e.target.value)}>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <input aria-label="Ссылка на файл Google Диска" placeholder="Ссылка на файл Google Диска" value={link} onChange={e=>setLink(e.target.value)} required/>
        <button type="submit">Выбрать файл</button>
      </form>:<p>Для импорта с Google Диска подключите Google в настройках.</p>}
    </>}
    {!!pending.length&&<>
      <p>Эти файлы будут отправлены в Bit Think для извлечения текста. Уберите конфиденциальные данные.</p>
      <div className="kb-preview">{pending.map(item=><label key={item.name}><input type="checkbox" checked onChange={()=>setPending(pending.filter(x=>x!==item))}/>{item.name}{!!item.revision&&' · обновить версию '+item.revision}</label>)}</div>
      <button type="button" onClick={()=>{
        current.current=pending
        setPending([])
        setWatch(!!pending[0].file_id||'showDirectoryPicker' in window)
        void sync()
      }}>Добавить ({pending.length})</button>
      <button type="button" onClick={()=>setPending([])}>Отмена</button>
    </>}
    {!!pending.length&&!pending[0].file_id&& !('showDirectoryPicker' in window)&&<p>В этом браузере доступен только разовый импорт.</p>}
    {watch&&<p>Проверяю изменения раз в минуту, пока открыта панель проекта. Новые файлы нужно выбрать отдельно. При удалении оригинала копия текста остаётся в проекте.</p>}
    {(watch||busy)&&<button type="button" onClick={stop}>Остановить</button>}
    {watch&&!busy&&<button type="button" onClick={()=>void sync()}>Проверить сейчас</button>}
    <div role="status">{status}</div>
    {!!errors.length&&<div className="kb-preview" role="alert">{errors.map(msg=><p key={msg}>{msg}</p>)}</div>}
  </details>
}

