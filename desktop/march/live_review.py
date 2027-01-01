"""Classify bar momentum via the installed TradingAgents ChatGPT client. No account data."""
import json,sys,os,ctypes
for k in list(os.environ):
 if k.startswith(('LANGSMITH','LANGCHAIN','OPENAI_')):os.environ.pop(k)
ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(),64)
from tradingagents.llm_clients import chatgpt_auth
from tradingagents.llm_clients.factory import create_llm_client
def review(x):
 if not chatgpt_auth.signed_in_as():raise RuntimeError('ChatGPT sign-in required')
 model=dict(chatgpt_auth.list_models())['GPT-6-Luna']
 client=create_llm_client('chatgpt',model,max_retries=0,timeout=45).get_llm()
 prompt='Classify technical momentum separately for each input using percentage changes over 5, 20 and 100 minutes. Weight persistent direction more than one short reversal. Use MIXED for ambiguity. Return only a JSON object with exactly the same instrument keys and UP, DOWN or MIXED values. No recommendations. '+json.dumps(x,allow_nan=False)
 text=str(client.invoke(prompt).text)
 votes=json.loads(text[text.index('{'):text.rindex('}')+1])
 if votes.keys()!=x.keys() or not set(votes.values())<={'UP','DOWN','MIXED'}:raise ValueError('Invalid review')
 return votes
if __name__=='__main__':
 x=json.load(sys.stdin)
 if not x or not set(x).issubset({'MGC 02-27','MNQ 03-27'}):raise ValueError()
 print(json.dumps(review(x)))
