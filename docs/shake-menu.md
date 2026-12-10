# The shake menu

A shake also turns the backlight on, so the first one only wakes the face. A second shake within
4 seconds opens the menu. Each question waits about 3 seconds: shake for yes, wait for no.

```mermaid
flowchart TD
    face(["Watchface"]) -- "1st shake" --> wake["Backlight on<br/>'Shake for menu' at the bottom<br/>(4 seconds)"]
    wake -- "no shake" --> face
    wake -- "2nd shake" --> any{"Cards on screen?"}

    any -- "yes" --> new["New cards?"]
    new -- "shake: yes" --> newdo["Fresh weather, calendar, trip<br/>+ the agent picks different suggestions"]
    new -- "wait: no" --> dis["Dismiss cards?"]
    dis -- "shake: yes" --> disdo["Cards slide away and stay away<br/>until there's a new reason:<br/>a new place or activity, an event coming up,<br/>a trip, the driving view"]
    dis -- "wait: no" --> face

    any -- "no" --> show["Show cards?"]
    show -- "shake: yes" --> showdo["Everything there is for right now,<br/>the agent's picks included"]
    show -- "wait: no" --> face

    newdo --> face
    disdo --> face
    showdo --> face
```

## Where the cards come from

The face guesses what you're doing from your phone's signals, and each guess (a *context*) has its
own set of cards. "Home cards" in the old *Different cards?* list meant "you guessed wrong, I'm at
home: show the home set". That list is gone from the menu; the guess corrects itself as you move.

```mermaid
flowchart LR
    signals["Phone signals<br/>GPS, speed, steps,<br/>calendar, time,<br/>saved Home / Work"] --> rules{"Rules guess<br/>what you're doing"}
    rules --> idle["Idle<br/>clock + picked for you"]
    rules --> home["Home<br/>weather, agenda,<br/>picked for you"]
    rules --> desk["Desk<br/>agenda, trip planner,<br/>insight"]
    rules --> walk["Walking<br/>steps, map"]
    rules --> run["Running<br/>pace, distance, map"]
    rules --> drive["Driving<br/>turn-by-turn"]
    rules --> venue["Restaurant / place<br/>hours, what to order"]
    rules --> ski["Skiing<br/>lifts, snow, map"]
    rules --> sleep["Sleeping<br/>nothing"]
```
