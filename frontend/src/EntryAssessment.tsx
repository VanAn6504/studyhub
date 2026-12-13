import { StudyStatus } from './ui/StudyStatus'
import {useState} from 'react'
import {ApiError,request,errorMessage} from './api'
import type {CourseRun} from './api'

type Attempt={id:string;items:{id:string;stem:string;options:Record<string,string>}[];
  answers:Record<string,string>;graded_at:string|null;correct_count:number|null;
  skill_results?:{name:string;total:number;correct:number}[]}

export default function EntryAssessment({run,csrfToken,teacher=false}:{run:CourseRun;csrfToken:string;teacher?:boolean}){
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [configured,setConfigured]=useState(false),[options,setOptions]=useState<{id:string;title:string;count:number}[]>([])
  const [quiz,setQuiz]=useState(''),[count,setCount]=useState(5),[attempt,setAttempt]=useState<Attempt|null>(null)
  const [answers,setAnswers]=useState<Record<string,string>>({})
  const base=teacher ? `/teaching/runs/${run.id}/entry-assessment` : `/course-runs/${run.id}/entry-assessment`
  async function load(){
    setBusy(true);setError('')
    try{
      const data=await request<{configured:boolean;options?:typeof options;attempt?:Attempt|null}>(base)
      setConfigured(data.configured);setOptions(data.options||[])
      setAttempt(data.attempt||null);setAnswers(data.attempt?.answers||{})
      setOpen(true)
     }catch(value){setError(value instanceof ApiError && value.status===404 ? 'Đánh giá đầu kỳ chưa khả dụng cho lớp này.' : errorMessage(value))}
    finally{setBusy(false)}
  }
  async function action(){
    if(busy)return
    setBusy(true);setError('')
    try{
      if(teacher){
        await request(base,{method:'PUT',csrfToken,body:{quiz_version_id:quiz,count}})
        setConfigured(true)
      }else{
        const result=await request<Attempt>(attempt ? `${base}/${attempt.id}/submit` : base,
          {method:'POST',csrfToken,...(attempt?{body:{answers}}:{})})
        setAttempt(result);setAnswers(result.answers)
      }
    }catch(value){setError(errorMessage(value))}
    finally{setBusy(false)}
  }
  return <section className="workspace-card">
    <button className="button button-secondary" disabled={busy} onClick={()=>open?setOpen(false):void load()}>
      {open?'Đóng đánh giá đầu kỳ':'Đánh giá đầu kỳ'}
    </button>
    {error&&<p role="alert">{error}</p>}
    {open&&<>
      <StudyStatus state={configured ? teacher || attempt?.graded_at ? 'mastered':'in_progress':'unknown'}>
        {!configured?'Chưa mở':teacher?'Đã mở':attempt?.graded_at?'Đã hoàn thành':attempt?'Đang làm':'Chưa bắt đầu'}
      </StudyStatus>
      <p>Kết quả giúp bạn nhận biết kiến thức cần ôn, được lưu riêng và không tính vào điểm quiz.</p>
      {teacher?<>
        <label>Quiz nguồn<select value={quiz} onChange={e=>setQuiz(e.target.value)}>
          <option value="">Chọn quiz đã công bố</option>
          {options.filter(x=>x.count>=5).map(x=><option key={x.id} value={x.id}>{x.title} · {x.count} câu</option>)}
        </select></label>
        <label>Số câu<input type="number" min={5} max={10} value={count} onChange={e=>setCount(Number(e.target.value))}/></label>
        <p>Lấy các câu đầu theo thứ tự quiz nguồn. Hãy kiểm tra câu hỏi trong ngân hàng trước khi mở.</p>
        <button className="button" disabled={busy||!quiz||count<5||count>10} onClick={()=>void action()}>Mở đánh giá đầu kỳ</button>
        {configured&&<p role="status">Đã mở đánh giá đầu kỳ cho lớp.</p>}
      </>:!configured?<p>Giảng viên chưa mở đánh giá đầu kỳ.</p>:attempt?.graded_at?
        <div><p role="status">Kết quả đầu kỳ {attempt.correct_count}/{attempt.items.length} câu đúng.</p>
          <ul>{attempt.skill_results?.map(x=><li key={x.name}>{x.name} · {x.correct}/{x.total} câu đúng</li>)}</ul>
          <p>Đây là nhận xét ban đầu, chưa thay đổi đánh giá thành thạo kỹ năng.</p>
        </div>:<>
        {attempt?.items.map(item=><fieldset key={item.id} disabled={busy}>
          <legend>{item.stem}</legend>
          {Object.entries(item.options).map(([key,text])=><label key={key}>
            <input type="radio" name={item.id} value={key} checked={answers[item.id]===key}
              onChange={()=>setAnswers(old=>({...old,[item.id]:key}))}/>{text}
          </label>)}
        </fieldset>)}
        <button className="button" disabled={busy||!!attempt&&attempt.items.some(x=>!answers[x.id])}
          onClick={()=>void action()}>{attempt?'Nộp đánh giá đầu kỳ':'Bắt đầu đánh giá'}</button>
      </>}
    </>}
  </section>
}
