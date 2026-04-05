import os
import httpx
import asyncio
from dotenv import load_dotenv
from pathlib import Path

async def test_groq():
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    api_key = os.getenv("GROQ_API_KEY")
    
    if not api_key:
        print("Error: GROQ_API_KEY not found in .env")
        return
        
    print(f"Using Groq API Key: {api_key[:10]}...")
    
    # Groq AI Chat Completions Endpoint
    url = "https://api.groq.com/openai/v1/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    
    payload = {
        "model": "llama-3.3-70b-versatile",
        "messages": [
            {"role": "system", "content": "You are a helpful assistant."},
            {"role": "user", "content": "Say 'Groq is active!'"}
        ],
        "temperature": 0.3,
        "max_tokens": 50,
    }
    
    async with httpx.AsyncClient() as client:
        try:
            response = await client.post(url, json=payload, headers=headers, timeout=20.0)
            print(f"Status: {response.status_code}")
            if response.status_code == 200:
                result = response.json()
                content = result["choices"][0]["message"]["content"]
                print(f"Response: {content}")
            else:
                print(f"Error Response: {response.text}")
        except Exception as e:
            print(f"Exception: {e}")

if __name__ == "__main__":
    asyncio.run(test_groq())
