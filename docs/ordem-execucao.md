Siga esta ordem, uma tarefa por vez, com um commit em cada:

**0. Antes de começar**
- Commitar os docs desta sessão.
- Mandar C1 e C2 ao cliente. Só travam as tarefas 16 e 17.

**A. [Execução REAL](docs/exec-plans/active/2026-12-15-lab-execucao-real.md)**
1. Conta do canal de trading no `DerivService` (R01)
2. Conta, padrão e execução conferidos no engine (R01, R02, R11)
3. Posse exclusiva do REAL com Web Locks (R08)
4. Executor e hook conferem conta, posse e stop no envio (R01, R04, R08)
5. Tela: botão diz PAPEL ou REAL (R05, R11)
6. Docs e verificação completa

**B. [Persistência](docs/exec-plans/active/2026-12-15-lab-persistencia-real.md)**

7. Resumo do dia sem o limite de 2.000 registros (R09)
8. Base e payout cotado no log (R10)
9. Banco e diário das ordens REAL (R03, R06, dívida 47)
10. Engine lê o REAL desse registro (R03)
11. Compra, liquidação e conferência pelo diário (R03, R06, dívida 47)
12. Docs e verificação completa

**C. [Combo no timeout](docs/exec-plans/active/2026-12-15-classico-combo-timeout.md)**

13. Somar a perna já liquidada (R07)

**D. [Conformidade e homologação](docs/exec-plans/active/2026-12-15-lab-conformidade-homologacao.md)**

14. LIMPAR e parâmetros refazem a análise de dígitos (R12)
15. Laboratório desligado não pede ticks (R13)
16. Confirmação manual não pula a prova (R15, depende de C1)
17. Disputa entre volatilidades documentada (R14, depende de C2)
18. Rótulo da base de cada vantagem (R16)
19. Remover a ponte vazia com o clássico (R17)
20. Mudanças globais da branch e texto do PR (R18)
21. Homologação em papel e em conta virtual

**O que pode mudar de lugar**
- **13 (Combo):** pode ser feita a qualquer momento antes da 21, mas não junto com a 3: as duas mexem em `useBearBot2.ts`.
- **16 e 17:** sem resposta do cliente, siga com as premissas do plano. Se C2 for "mesmo epoch", a 17 vira um plano próprio.
- **Teste de loss virtual em papel (30 min, parte da 21):** já pode ser feito hoje.

**Marcos**
- Entre a 2 e a 4, o REAL do laboratório fica bloqueado e o `tsc` acusa erro. É esperado.
- REAL em conta virtual: só na 21.
- REAL com dinheiro: só depois da 21 aprovada.
