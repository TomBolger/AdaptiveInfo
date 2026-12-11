# The shake menu

A shake also turns the backlight on, so the first one only wakes the face. A second shake within
4 seconds opens the menu. Each question waits about 3 seconds: shake for yes, wait to skip.
**Waiting never changes anything**: it moves on to the next question, or closes the menu. The
agent's own questions work the same way (a no never acts), and every conversation is kept under
*Recent conversations* in settings.

```mermaid
flowchart TD
    face(["Watchface"]) -- "1st shake" --> wake["Backlight on<br/>'Shake for menu' at the bottom<br/>(4 seconds)"]
    wake -- "no shake" --> face
    wake -- "2nd shake" --> any{"What's on screen?"}

    any -- "cards" --> dm["Dismiss a card?"]
    dm -- "wait: skip" --> chat1["Chat with the agent?"]
    chat1 -- "wait: skip" --> face
    dm -- "shake: yes" --> fetch["Fetch new cards?"]
    fetch -- "shake: yes" --> fetchdo["Fresh weather, calendar, trip<br/>+ different suggestions"]
    fetch -- "wait: skip" --> one["Dismiss Weather?<br/>Dismiss Design review?<br/>… one per card on screen"]
    one -- "shake: yes" --> onedo["That card slides away; the rest<br/>are laid out again. It stays away<br/>until its event ends (or a few hours)"]
    onedo --> irr["Was it irrelevant to you?"]
    irr -- "shake: yes" --> less["Less of that kind of card"]
    irr -- "wait: skip" --> face
    one -- "wait: skip (after the last card)" --> clear["Clear the screen?"]
    clear -- "shake: yes" --> cleardo["All cards slide away until<br/>there's a new reason for cards"]
    clear -- "wait: skip" --> face

    any -- "no cards" --> show["Show cards?"]
    show -- "shake: yes" --> showdo["Everything there is for right now"]
    show -- "wait: skip" --> chat2["Chat with the agent?"]
    chat2 -- "wait: skip" --> face

    any -- "driving" --> exit["Exit driving mode?"]
    exit -- "wait: skip" --> chat3["Chat with the agent?"]
    chat3 -- "wait: skip" --> stop["Stop directions?<br/>(when routed)"]
    stop -- "shake: yes" --> nodest["Just the map, no route"]
    stop -- "wait: skip" --> face

    chat1 -- "shake: yes" --> agent
    chat2 -- "shake: yes" --> agent
    chat3 -- "shake: yes" --> agent
    agent["Bouncing dots while the agent's<br/>questions get ready (written when<br/>the menu opened)"] --> q["Up to 3 yes/no questions<br/>'Going out for lunch?' → 'To Burger Barn?'"]
    q --> act["A yes acts: a route, a type shown more,<br/>a note about you. A no or a wait<br/>only moves on: nothing changes"]

    fetchdo --> face
    less --> face
    cleardo --> face
    showdo --> face
    nodest --> face
    act --> face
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
